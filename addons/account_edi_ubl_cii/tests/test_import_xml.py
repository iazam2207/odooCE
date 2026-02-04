from odoo.tools import file_open
from odoo.tests.common import tagged
from odoo.addons.account.tests.common import AccountTestInvoicingCommon
from odoo.addons.account.tests.test_account_incoming_supplier_invoice import TestAccountInvoiceImportMixin


@tagged('post_install', '-at_install')
class TestImportXML(AccountTestInvoicingCommon, TestAccountInvoiceImportMixin):
    def test_import_xml_with_embedded_pdf(self):
        with file_open("account_edi_ubl_cii/tests/test_files/xml_with_embedded_pdf.xml", 'rb') as file:
            xml_vals = {'name': 'invoice.xml', 'raw': file.read(), 'mimetype': 'application/xml'}

        self.assert_attachment_import(
            origin='journal',
            attachments_vals=[xml_vals],
            expected_invoices={
                1: {
                    'invoice.xml': {
                        'on_invoice': True,
                        'on_message': True,
                        'is_decoded': True,
                        'is_new': True,
                    },
                    'test_pdf.pdf': {
                        'on_invoice': True,
                        'on_message': True,
                    },
                },
            },
        )

        self.assert_attachment_import(
            origin='mail_alias',
            attachments_vals=[xml_vals],
            expected_invoices={
                1: {
                    'invoice.xml': {
                        'on_message': True,
                        'is_decoded': True,
                        'is_new': True,
                    },
                    'test_pdf.pdf': {
                        'on_invoice': True,
                        'on_message': True,
                    },
                },
            },
        )
