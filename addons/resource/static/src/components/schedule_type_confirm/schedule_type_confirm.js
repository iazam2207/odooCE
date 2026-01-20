import { radioField, RadioField } from "@web/views/fields/radio/radio_field";
import { _t } from "@web/core/l10n/translation";
import { registry } from "@web/core/registry";
import { useService } from "@web/core/utils/hooks";
import { ConfirmationDialog } from "@web/core/confirmation_dialog/confirmation_dialog";

export class ScheduleTypeConfirmRadioField extends RadioField {
    setup() {
        super.setup();
        this.dialog = useService("dialog");
    }

    /**
     * @override
     */
    onChange(value) {
        this.dialog.add(ConfirmationDialog, {
            title: "Calendar Type Change",
            body: _t("Are you sure? All the previous attendances will be delete for this calendar"),
            confirmLabel: _t("Continue"),
            confirm: () => {
                super.onChange(...arguments);
                this.props.record.save();
            },
            cancel: () => this.props.record.load(),
        });
    }
}

export const scheduleTypeConfirmRadioField = {
    ...radioField,
    component: ScheduleTypeConfirmRadioField,
    displayName: _t("Confirm the schedule type change"),
};

registry.category("fields").add("schedule_type_confirm", scheduleTypeConfirmRadioField);
