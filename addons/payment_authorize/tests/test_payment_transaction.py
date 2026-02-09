# Part of Odoo. See LICENSE file for full copyright and licensing details.

from odoo.tests import tagged

from odoo.addons.payment_authorize.tests.common import AuthorizeCommon


@tagged('post_install', '-at_install')
class TestPaymentTransaction(AuthorizeCommon):
    def test_extract_reference_finds_transaction_by_reference_id(self):
        """Test that return from checkout extracts reference correctly."""
        tx = self._create_transaction('redirect')
        return_data = {'referenceId': tx.reference}
        ref = self.env['payment.transaction']._extract_reference('authorize', return_data)
        self.assertEqual(ref, tx.reference)

    def test_extract_reference_finds_transaction_by_invoice_number(self):
        """Test that webhook extracts reference from invoiceNumber."""
        tx = self._create_transaction('direct')
        webhook_data = {
            'eventType': 'net.authorize.payment.authcapture.created',
            'payload': {'invoiceNumber': tx.reference},
        }
        ref = self.env['payment.transaction']._extract_reference('authorize', webhook_data)
        self.assertEqual(ref, tx.reference)
