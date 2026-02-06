import { _t } from "@web/core/l10n/translation";
import { PaymentInterface } from "@point_of_sale/app/utils/payment/payment_interface";
import { AlertDialog } from "@web/core/confirmation_dialog/confirmation_dialog";
import { register_payment_method } from "@point_of_sale/app/services/pos_store";
import { TextInputPopup } from "@point_of_sale/app/components/popups/text_input_popup/text_input_popup";
import { makeAwaitable } from "@point_of_sale/app/utils/make_awaitable_dialog";
import { MpesaTransactionPopup } from "@pos_safaricom/app/components/popups/mpesa_transaction_popup";

export class PaymentSafaricom extends PaymentInterface {
    setup() {
        super.setup(...arguments);
        this.paymentLineResolvers = {};
    }

    sendPaymentRequest(uuid) {
        super.sendPaymentRequest(uuid);
        if (this.payment_method_id.safaricom_payment_type == "mpesa_express") {
            return this._mpesa_express_pay(uuid);
        } else {
            return this._lipa_na_mpesa_pay(uuid);
        }
    }

    _call_safaricom(data, action, paymentLine) {
        return this.env.services.orm.silent.call("pos.payment.method", action, [
            [this.payment_method_id.id],
            data,
        ]);
    }

    _call_safaricom_no_data(action, paymentLine) {
        return this.env.services.orm.silent.call("pos.payment.method", action, [
            [this.payment_method_id.id],
        ]);
    }

    _safaricom_handle_response(response, paymentLine) {
        if (response.error && response.error !== "Success") {
            this._show_error(response.error);
            paymentLine.setPaymentStatus("retry");
            return false;
        }
        paymentLine.uiState = paymentLine.uiState || {};
        // Store the IDs from Safaricom for matching with callback
        if (response.checkout_request_id) {
            paymentLine.uiState.safaricom_checkout_request_id = response.checkout_request_id;
        }
        if (response.merchant_request_id) {
            paymentLine.uiState.safaricom_merchant_request_id = response.merchant_request_id;
        }
        return this.waitForPaymentConfirmation(paymentLine);
    }

    async _mpesa_express_pay(uuid) {
        const order = this.pos.getOrder();
        const line = order.payment_ids.find((paymentLine) => paymentLine.uuid === uuid);

        if (!line) {
            this._show_error(_t("Payment line not found"));
            return Promise.resolve(false);
        }

        if (line.amount < 0) {
            this._show_error(_t("Cannot process transactions with negative amount."));
            return Promise.resolve(false);
        }

        // Get default phone number from customer if available
        const defaultPhone = order.partner?.phone || "";

        // Prompt user to enter phone number
        const phoneNumber = await makeAwaitable(this.env.services.dialog, TextInputPopup, {
            title: _t("M-Pesa Phone Number"),
            placeholder: "254712345678",
            startingValue: defaultPhone,
        });

        if (!phoneNumber) {
            this._show_error(_t("Phone number is required for M-Pesa payment."));
            return Promise.resolve(false);
        }

        line.setPaymentStatus("waitingCard");

        const data = {
            amount: Math.round(line.amount),
            phone_number: phoneNumber,
            account_reference: order.name || order.uuid,
            transaction_desc: `Payment for ${order.name || "Order"}`,
            checkout_request_id: line.uuid,
        };

        return this._call_safaricom(data, "mpesa_express_send_payment_request", line).then((data) =>
            this._safaricom_handle_response(data, line)
        );
    }

    waitForPaymentConfirmation(paymentLine) {
        return new Promise((resolve) => {
            // Store resolver to be called from callback
            this.paymentLineResolvers[paymentLine.uuid] = resolve;
        });
    }

    // Method to complete payment from callback
    completePayment(paymentLine, success) {
        const resolver = this.paymentLineResolvers[paymentLine.uuid];
        if (resolver) {
            delete this.paymentLineResolvers[paymentLine.uuid];
            resolver(success);
        }
    }

    isPaymentSuccessful(notification) {
        return notification && notification.success === true;
    }

    handleSuccessResponse(line, notification) {
        line.transaction_id = notification.transaction_id;
        line.card_type = "M-Pesa";
        if (notification.phone_number) {
            line.cardholder_name = notification.phone_number;
        }
    }

    _show_error(msg, title) {
        if (!title) {
            title = _t("Safaricom M-Pesa Error");
        }
        this.env.services.dialog.add(AlertDialog, {
            title: title,
            body: msg,
        });
    }

    async _lipa_na_mpesa_pay(uuid) {
        const order = this.pos.getOrder();
        const line = order.payment_ids.find((paymentLine) => paymentLine.uuid === uuid);

        if (!line) {
            this._show_error(_t("Payment line not found"));
            return Promise.resolve(false);
        }

        if (line.amount < 0) {
            this._show_error(_t("Cannot process transactions with negative amount."));
            return Promise.resolve(false);
        }

        line.setPaymentStatus("waitingCard");

        const data = await this._call_safaricom_no_data("lipa_na_mpesa_register_urls", line);
        this._safaricom_handle_response(data, line);
        const transaction = await makeAwaitable(this.env.services.dialog, MpesaTransactionPopup);

        if (!transaction) {
            return;
        }

        const result = order.addPaymentline(this.payment_method_id);
        if (!result.status) {
            return false;
        }
        const paymentline = order.selected_paymentline;
        order.removePaymentline(line);
        debugger;
        paymentline.setAmount(transaction.amount);
        paymentline.transaction_id = transaction.id;
        paymentline.card_type = "M-Pesa";
        paymentline.cardholder_name = transaction.phone;
        paymentline.setPaymentStatus("done");

        // Change the amount of the payment line to the amount of the transaction
        // and set the payment status of the transaction to done
        // and setPaymentStatus to done too
    }
}

register_payment_method("safaricom", PaymentSafaricom);
