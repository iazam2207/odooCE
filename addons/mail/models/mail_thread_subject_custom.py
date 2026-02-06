from odoo import fields, models


class MailThreadSubjectCustom(models.AbstractModel):
    """A thread with a customizable default subject."""

    _name = 'mail.thread.subject.custom'
    _description = 'Thread Custom Subject Mixin'
    _inherit = 'mail.thread'

    mail_custom_subject = fields.Char('Mail Subject')

    def _message_compute_subject(self):
        """Use the custom subject if set."""
        # we can assume the subject is sized appropriately
        return self.mail_custom_subject or super()._message_compute_subject()

    def try_update_custom_subject(self, custom_subject):
        if (
            custom_subject
            and not self.env.user._is_superuser()  # should only update if a real user is posting
            and self.sudo(False).has_access('write')
            and self.mail_custom_subject != custom_subject
        ):
            self.mail_custom_subject = custom_subject
            return True
        return False
