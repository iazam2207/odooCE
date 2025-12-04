import { RelationalModel } from "@web/model/relational_model/relational_model";

export class MailComposerModel extends RelationalModel {
    /**
     * Update the context to add the value of the template before any change
     * @override
     */
    async _onchange(config, params) {
        return super._onchange(
            {
                ...config,
                context: {
                    ...config.context,
                    mail_composer_previous_template_id: this.root?.data?.template_id?.id ?? false,
                },
            },
            params
        );
    }
}
