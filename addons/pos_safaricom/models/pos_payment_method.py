# Part of Odoo. See LICENSE file for full copyright and licensing details.
import base64
import logging
from datetime import datetime

import requests

from odoo import _, api, fields, models
from odoo.exceptions import UserError
from odoo.tools import hash_sign

_logger = logging.getLogger(__name__)
TIMEOUT = 10


class PosPaymentMethod(models.Model):
    _inherit = 'pos.payment.method'

    # Credentials from Mpesa
    consumer_key = fields.Char(string="Consumer Key")
    consumer_secret = fields.Char(string="Consumer Secret")
    business_short_code = fields.Char(string="Business Short Code")
    passkey = fields.Char(string="Passkey")
    safaricom_test_mode = fields.Boolean(string="Test Mode", default=True, help="Use sandbox environment")
    safaricom_payment_type = fields.Selection(
        selection=[('mpesa_express', 'M-PESA Express'), ('lipa_na_mpesa', 'Lipa na M-PESA')],
        string="Payment Type",
        default='mpesa_express',
    )

    pos_session_id = fields.Many2one(string="POS Session", comodel_name="pos.session")
    order_reference = fields.Char(string="Order Reference")
    amount = fields.Float(string="Amount")

    def _get_payment_terminal_selection(self):
        return super()._get_payment_terminal_selection() + [('safaricom', 'M-Pesa')]

    @api.model
    def _load_pos_data_fields(self, config):
        params = super()._load_pos_data_fields(config)
        params += ['safaricom_test_mode', 'safaricom_payment_type', 'business_short_code']
        return params

    def _get_express_simulate_endpoint(self):
        """STK Push endpoint"""
        if self.safaricom_test_mode:
            return 'https://sandbox.safaricom.co.ke/mpesa/stkpush/v1/processrequest'
        return 'https://api.safaricom.co.ke/mpesa/stkpush/v1/processrequest'

    def _get_express_query_endpoint(self):
        """Check status of a Lipa Na M-Pesa Online Payment"""
        if self.safaricom_test_mode:
            return 'https://sandbox.safaricom.co.ke/mpesa/stkpushquery/v1/query'
        return 'https://api.safaricom.co.ke/mpesa/stkpushquery/v1/query'

    def _get_oauth_endpoint(self):
        """OAuth endpoint to get access token"""
        if self.safaricom_test_mode:
            return 'https://sandbox.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials'
        return 'https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials'

    def _get_lipa_na_mpesa_simulate_endpoint(self):
        if self.safaricom_test_mode:
            return 'https://sandbox.safaricom.co.ke/mpesa/c2b/v2/registerurl'
        return 'https://api.safaricom.co.ke/mpesa/c2b/v2/registerurl'

    def _bearer_token(self):
        """Get OAuth access token"""
        self.ensure_one()

        if not self.consumer_key or not self.consumer_secret:
            raise UserError(_("Consumer Key and Consumer Secret are required for Safaricom M-Pesa"))

        try:
            consumer_key = self.consumer_key.strip() if self.consumer_key else ''
            consumer_secret = self.consumer_secret.strip() if self.consumer_secret else ''

            auth = requests.auth.HTTPBasicAuth(consumer_key, consumer_secret)
            response = requests.get(self._get_oauth_endpoint(), auth=auth, timeout=TIMEOUT)

            response.raise_for_status()

            data = response.json()
            access_token = data.get('access_token')

            if not access_token:
                raise UserError(_("Failed to retrieve access token from Safaricom"))

            _logger.info("Successfully got access token: %s...", access_token[:20] if access_token else 'None')
            return access_token

        except requests.exceptions.RequestException as e:
            _logger.error("Failed to get Safaricom access token: %s", e)
            if hasattr(e, 'response') and e.response is not None:
                _logger.error("Response body: %s", e.response.text)
            raise UserError(_("Failed to connect to Safaricom API: %s") % e) from e

    def _get_password(self, timestamp=None):
        """Generate password for STK Push"""
        if not timestamp:
            timestamp = datetime.now().strftime('%Y%m%d%H%M%S')

        password_str = f"{self.business_short_code}{self.passkey}{timestamp}"
        return base64.b64encode(password_str.encode()).decode()

    def _format_phone_number(self, phone):
        """Format phone number to Safaricom format (254XXXXXXXXX)"""
        phone = ''.join(filter(str.isdigit, phone)).lstrip('0')

        # Add country code if not present
        if not phone.startswith('254'):
            phone = '254' + phone

        return phone

    def mpesa_express_send_payment_request(self, data):
        """Send STK Push payment request to customer's phone"""
        self.ensure_one()

        try:
            access_token = self._bearer_token()
            timestamp = datetime.now().strftime('%Y%m%d%H%M%S')
            password = self._get_password(timestamp)

            phone_number = self._format_phone_number(data.get('phone_number', ''))

            if not phone_number or len(phone_number) != 12:
                return {'error': _("Invalid phone number format. Please use format: 2547XXXXXXXX")}

            payload = {
                'BusinessShortCode': self.business_short_code,
                'Password': password,
                'Timestamp': timestamp,
                'TransactionType': 'CustomerPayBillOnline',
                'Amount': int(data.get('amount', 0)),
                'PartyA': phone_number,
                'PartyB': self.business_short_code,
                'PhoneNumber': phone_number,
                'CallBackURL': f"{self.get_base_url()}/pos_safaricom/callback",
                'AccountReference': data.get('account_reference', 'POS Payment'),
                'TransactionDesc': data.get('transaction_desc', 'Payment'),
                }

            headers = {
                'Authorization': f'Bearer {access_token}',
                'Content-Type': 'application/json',
            }

            response = requests.post(
                self._get_express_simulate_endpoint(),
                json=payload,
                headers=headers,
                timeout=TIMEOUT,
            )

            result = response.json()

            if result.get('ResponseCode') == '0':
                return {
                    'success': False,  # Not successful yet, waiting for customer confirmation
                    'checkout_request_id': result.get('CheckoutRequestID'),
                    'merchant_request_id': result.get('MerchantRequestID'),
                    'message': result.get('CustomerMessage', 'Payment request sent to customer phone'),
                }

            return {
                'error': result.get('errorMessage') or result.get('CustomerMessage', 'Payment request failed'),
            }

        except (requests.exceptions.RequestException, ValueError) as e:
            _logger.error("Safaricom payment request error: %s", e)
            return {'error': e}

    def retrieve_payment_status(self, merchant_request_id, checkout_request_id, result_code, result_desc, callback_metadata=None):
        """Process payment status from callback and notify POS sessions"""
        self.ensure_one()

        payment_successful = (result_code == 0)

        payment_data = {
            'merchant_request_id': merchant_request_id,
            'checkout_request_id': checkout_request_id,
            'result_code': result_code,
            'result_desc': result_desc,
            'success': payment_successful,
        }

        if payment_successful and callback_metadata:
            metadata_items = callback_metadata.get('Item', [])
            for item in metadata_items:
                name = item.get('Name')
                value = item.get('Value')

                if name == 'Amount':
                    payment_data['amount'] = value
                elif name == 'MpesaReceiptNumber':
                    payment_data['transaction_id'] = value
                elif name == 'TransactionDate':
                    payment_data['transaction_date'] = str(value)
                elif name == 'PhoneNumber':
                    payment_data['phone_number'] = str(value)

        # Notify all active POS sessions using this payment method
        self._notify_payment_status(payment_data)
        return payment_data

    def validate_payment(self, bill_ref_number, trans_amount, business_short_code, msisdn):
        """Validate the payment before charging the customer"""
        self.ensure_one()

        try:
            access_token = self._bearer_token()

            payload = {
                'ResultCode': "0",
                'ResultDesc': "Accepted",
            }

            headers = {
                'Authorization': f'Bearer {access_token}',
                'Content-Type': 'application/json',
            }

            response = requests.post(
                self._get_lipa_na_mpesa_simulate_endpoint(),
                json=payload,
                headers=headers,
                timeout=TIMEOUT,
            )
            result = response.json()

            if result.get('ResponseCode') == '0':
                return {
                    'success': True,
                    'message': result.get('ResponseDescription', 'URLs registered successfully'),
                }

            return {
                'error': result.get('errorMessage') or result.get('ResponseDescription', 'Failed to register URLs'),
            }

        except (requests.exceptions.RequestException, ValueError) as e:
            _logger.error("Failed to register URLs: %s", e)
            return {'error': e}

    def _notify_payment_status(self, payment_data):
        """Notify POS sessions about payment status via bus"""
        self.ensure_one()

        active_sessions = self.env['pos.session'].search([
            ('state', '=', 'opened'),
            ('config_id.payment_method_ids', 'in', self.ids),
        ])

        for pos_session in active_sessions:
            pos_session.config_id._notify('SAFARICOM_LATEST_RESPONSE', {
                'merchant_request_id': payment_data.get('merchant_request_id'),
                'checkout_request_id': payment_data.get('checkout_request_id'),
                'success': payment_data.get('success', False),
                'transaction_id': payment_data.get('transaction_id', ''),
                'phone_number': payment_data.get('phone_number', ''),
                'amount': payment_data.get('amount', 0),
                'result_desc': payment_data.get('result_desc', ''),
            })

    def lipa_na_mpesa_register_urls(self):
        """
        Register C2B URLs for Lipa na M-PESA
        The ValidationURL is the URL that will be called to validate the payment beforte charges the customer if business has activated it.
        The ConfirmationURL is the URL that will be called when the payment is successful or unsucessful.
        The ResponseType is set to Completed to charge the customer even if the ValidationURL returns an error or is unreachable.
        """
        self.ensure_one()

        try:
            access_token = self._bearer_token()

            payload_hash = {
                "pos_session_id": self.pos_session_id.id,
                "payment_method_id": self.id,
            }

            signed_hash_payload = hash_sign(self.sudo().env, "pos_safaricom", payload_hash)

            payload = {
                'ShortCode': self.business_short_code,
                'ResponseType': 'Completed',
                'ValidationURL': f"{self.get_base_url()}/c2b/validation/callback?payload={signed_hash_payload}",
                'ConfirmationURL': f"{self.get_base_url()}/c2b/confirmation/callback?payload={signed_hash_payload}",
            }

            headers = {
                'Authorization': f'Bearer {access_token}',
                'Content-Type': 'application/json',
            }

            response = requests.post(
                self._get_lipa_na_mpesa_simulate_endpoint(),
                json=payload,
                headers=headers,
                timeout=TIMEOUT,
            )
            result = response.json()

            if result.get('ResponseCode') == '0':
                return {
                    'success': True,
                    'message': result.get('ResponseDescription', 'URLs registered successfully'),
                }

            return {
                'error': result.get('errorMessage') or result.get('ResponseDescription', 'Failed to register URLs'),
            }

        except (requests.exceptions.RequestException, ValueError) as e:
            _logger.error("Failed to register URLs: %s", e)
            return {'error': e}

    def create_payment_transaction(self, trans_id, trans_amount, msisdn, business_short_code, name):
        """Create a payment transaction for the payment"""
        self.ensure_one()

        if (self.env['transaction.lipa.na.mpesa'].search([('trans_id', '=', trans_id)])):
            return

        transaction = self.env['transaction.lipa.na.mpesa'].create({
            'trans_id': trans_id,
            'name': name,
            'amount': int(float(trans_amount)),
            'number': msisdn,
            'received_at': datetime.now(),
        })

        for pos_config in self.config_ids:
            pos_config._notify('NEW_LIPA_NA_MPESA_TRANSACTION', {})
