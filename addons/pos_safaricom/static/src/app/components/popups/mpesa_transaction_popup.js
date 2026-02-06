import { Component, useState, useEffect } from "@odoo/owl";
import { Dialog } from "@web/core/dialog/dialog";
import { usePos } from "@point_of_sale/app/hooks/pos_hook";
import { useService } from "@web/core/utils/hooks";

export class MpesaTransactionPopup extends Component {
    static components = { Dialog };
    static template = "pos_safaricom.MpesaTransactionPopup";
    static props = ["close", "getPayload"];

    setup() {
        this.pos = usePos();
        this.state = useState({ transactions: [] });
        this.ui = useService("ui");
        this.tx = null;
        useEffect(
            () => {
                this.updateTransactions();
            },
            () => [this.pos.lipaLastNotificationTime]
        );
    }

    async updateTransactions() {
        const records = await this.pos.data.searchRead("transaction.lipa.na.mpesa", []);
        if (records.length > 0) {
            this.state.transactions = records.map((r) => ({
                name: r.name,
                phone: r.number,
                amount: r.amount,
                received_at: r.received_at,
            }));
        }
    }

    confirm(tx) {
        this.props.getPayload(tx);
        this.props.close();
    }

    cancel() {
        this.props.close();
    }
}
