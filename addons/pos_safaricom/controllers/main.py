# Part of Odoo. See LICENSE file for full copyright and licensing details.
import json
import logging

from odoo import http
from odoo.http import request
from odoo.tools import verify_hash_signed

_logger = logging.getLogger(__name__)


class SafaricomController(http.Controller):

    @http.route('/pos_safaricom/callback', type='json', auth='public', methods=['POST'], csrf=False)
    def safaricom_callback(self, **kwargs):
        """Handle M-Pesa STK Push callback"""

        try:
            raw_data = request.httprequest.data.decode('utf-8') if request.httprequest.data else ''
            _logger.info('Raw callback data: %s', raw_data)

            if raw_data:
                data = json.loads(raw_data)
            else:
                data = kwargs

            # Extract STK callback details
            stk_callback = data.get('Body', {}).get('stkCallback', {})

            if stk_callback:
                result_code = stk_callback.get('ResultCode')
                result_desc = stk_callback.get('ResultDesc')
                checkout_request_id = stk_callback.get('CheckoutRequestID')
                merchant_request_id = stk_callback.get('MerchantRequestID')
                callback_metadata = stk_callback.get('CallbackMetadata', {})

                payment_methods = request.env['pos.payment.method'].sudo().search([
                    ('use_payment_terminal', '=', 'safaricom'),
                ])

                for payment_method in payment_methods:
                    try:
                        payment_method.retrieve_payment_status(
                            merchant_request_id,
                            checkout_request_id,
                            result_code,
                            result_desc,
                            callback_metadata,
                        )
                    except Exception as e:
                        _logger.exception('Error processing payment status for method %s', payment_method.id)

            else:
                _logger.warning('No stkCallback found in data')

        except (json.JSONDecodeError, ValueError) as e:
            _logger.exception('Error processing Safaricom callback: %s', e)

    @http.route('/c2b/validation/callback', type="http", auth='public', methods=['POST'], csrf=False)
    def c2b_validation_callback(self, payload):
        """
        Validate the payment before charging the customer
        For now, we accept all payments (ResponseType is set to 'Completed')
        """
        try:
            raw_data = request.httprequest.data.decode('utf-8') if request.httprequest.data else ''

            payment_method_sudo = request.env["pos.payment.method"].sudo()
            decoded_payload = verify_hash_signed(payment_method_sudo.env, "pos_safaricom", payload)

            if raw_data and decoded_payload:

                data = json.loads(raw_data)

                trans_amount = data.get('TransAmount')
                business_short_code = data.get('BusinessShortCode')
                bill_ref_number = data.get('BillRefNumber')
                msisdn = data.get('MSISDN')

                _logger.info('Payment confirmed: Amount=%s, BusinessShortCode=%s, BillRefNumber=%s, Phone=%s',
                            trans_amount, business_short_code, bill_ref_number, msisdn)

                return request.make_response(json.dumps({
                    "ResultCode": "0",
                    "ResultDesc": "Accepted",
                }), [('Content-Type', 'application/json')])

        except Exception as e:
            _logger.exception('Error in C2B validation callback: %s', e)
            return request.make_response(json.dumps({
                        "ResultCode": "C2B00011",
                        "ResultDesc": "Rejected",
                    }), [('Content-Type', 'application/json')])

    @http.route('/c2b/confirmation/callback', type='http', auth='public', methods=['POST'], csrf=False)
    def c2b_confirmation_callback(self, payload):
        """
        Handle C2B payment confirmation - customer has paid via Lipa na M-PESA
        """
        try:
            raw_data = request.httprequest.data.decode('utf-8') if request.httprequest.data else ''
            _logger.info('C2B Confirmation callback received!')
            _logger.info('Raw data: %s', raw_data)

            payment_method_sudo = request.env["pos.payment.method"].sudo()
            decoded_payload = verify_hash_signed(payment_method_sudo.env, "pos_safaricom", payload)

            if raw_data and decoded_payload:
                data = json.loads(raw_data)

                # Extract payment details
                trans_amount = data.get('TransAmount')
                trans_id = data.get('TransID')
                msisdn = data.get('MSISDN')  # Customer phone number
                business_short_code = data.get('BusinessShortCode')
                name = data.get('FirstName')

                _logger.info('Payment confirmed: Amount=%s, TransID=%s, Phone=%s',
                            trans_amount, trans_id, msisdn)

                payment_methods = request.env['pos.payment.method'].sudo().search([
                        ('use_payment_terminal', '=', 'safaricom'),
                    ])

                for payment_method in payment_methods:
                    try:
                        payment_method.create_payment_transaction(trans_id, trans_amount, msisdn, business_short_code, name)
                    except Exception as e:
                        _logger.exception('Error creating payment transaction for method %s', payment_method.id)

                return request.make_response(json.dumps({
                    "ResultCode": "0",
                    "ResultDesc": "Accepted",
                }), [('Content-Type', 'application/json')])

        except Exception as e:
            _logger.exception('Error in C2B confirmation callback: %s', e)
            return request.make_response(json.dumps({
                "ResultCode": "0",
                "ResultDesc": "Accepted",
            }), [('Content-Type', 'application/json')])
