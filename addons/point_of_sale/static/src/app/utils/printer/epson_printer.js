import { BasePrinter } from "@point_of_sale/app/utils/printer/base_printer";
import { _t } from "@web/core/l10n/translation";
import { getTemplate } from "@web/core/templates";
import { createElement, append, createTextNode } from "@web/core/utils/xml";

const STATUS_ROLL_PAPER_HAS_RUN_OUT = 0x00080000;
const STATUS_ROLL_PAPER_HAS_ALMOST_RUN_OUT = 0x00020000;
const ERROR_CODE_PRINTER_NOT_REACHABLE = "PRINTER_NOT_REACHABLE";

function ePOSPrint(children) {
    let ePOSLayout = getTemplate("point_of_sale.ePOSLayout");
    if (!ePOSLayout) {
        throw new Error("'ePOSLayout' not loaded");
    }
    ePOSLayout = ePOSLayout.cloneNode(true);
    const [eposPrintEl] = ePOSLayout.getElementsByTagName("epos-print");
    append(eposPrintEl, children);
    // IMPORTANT: Need to remove `xmlns=""` in the image and cut elements.
    // > Otherwise, the print request will succeed but it the printer device won't actually do the printing.
    return ePOSLayout.innerHTML.replaceAll(`xmlns=""`, "");
}

/**
 * Sends print request to ePos printer that is directly connected to the local network.
 */
export class EpsonPrinter extends BasePrinter {
    setup({ printer }) {
        super.setup(...arguments);

        const protocol = printer.use_lna ? "http:" : window.location.protocol;
        this.url = protocol + "//" + printer.epson_printer_ip;
        this.address = this.url + "/cgi-bin/epos/service.cgi?devid=local_printer";
        this.id = printer.id;
        this.name = printer.name;
        this.use_lna = printer.use_lna;
    }

    get STYLE_MAPPING() {
        const base = super.STYLE_MAPPING;

        const models_80mm = [
            "tm_t88_80",
            "tm_t70_80",
            "tm_t90_80",
            "tm_t90_kp",
            "tm_l100_80",
            "tm_p80_48",
            "tm_p80_42",
            "tm_p80ii_80_48",
            "tm_p80ii_80_42",
            "tm_t20_80",
            "tm_m30_80",
            "tm_m50_80",
            "tm_m55_80",
            "tm_t82_80",
            "tm_t83_80",
            "tm_l90_re",
            "tm_l90_la",
            "tm_h60_re",
        ];

        const models_58mm = [
            "tm_t88_58",
            "tm_t70_58",
            "tm_t90_58",
            "tm_l100_58",
            "tm_p60_58",
            "tm_p60_la",
            "tm_p80ii_58",
            "tm_p20_58",
            "tm_t20_58",
            "tm_m10_58",
            "tm_m30_58",
            "tm_m50_58",
            "tm_m55_58",
            "tm_t82_58",
            "tm_t83_58",
            "tm_u33_58",
        ];

        const mapToStyle = (keys, style) =>
            keys.reduce((acc, key) => ({ ...acc, [key]: style }), {});

        return {
            ...base,

            ...mapToStyle(models_80mm, base[80]),
            ...mapToStyle(models_58mm, base[58]),

            // ============================================
            // CUSTOM OVERRIDES (Impact / Special Sizes)
            // ============================================

            tm_u22_76: { maxWidth: 200, fontSize: 12 },
            tm_u22_70: { maxWidth: 180, fontSize: 12 },
            tm_u22_58: { maxWidth: 150, fontSize: 12 },
            tm_u33_76: { ...base[80], maxWidth: 400 },
            tm_u33_70: { ...base[80], maxWidth: 380 },
            tm_p60_60: { ...base[58], maxWidth: 375 },
            tm_l100_40: { maxWidth: 240, fontSize: 14 },
        };
    }

    /**
     * @override
     * Create the raster data from a canvas
     */
    processCanvas(canvas) {
        const rasterData = this.canvasToRaster(canvas);
        const encodedData = this.encodeRaster(rasterData);
        return ePOSPrint([
            createElement(
                "image",
                {
                    width: canvas.width,
                    height: canvas.height,
                    align: "center",
                },
                [createTextNode(encodedData)]
            ),
            createElement("cut", { type: "feed" }),
        ]);
    }

    /**
     * @override
     */
    openCashbox() {
        const pulse = ePOSPrint([createElement("pulse")]);
        this.sendPrintingJob(pulse);
    }

    /**
     * @override
     */
    async sendPrintingJob(img) {
        const params = {
            method: "POST",
            body: img,
            signal: AbortSignal.timeout(15000),
        };

        if (this.use_lna) {
            params.targetAddressSpace = "local";
        }

        try {
            const res = await fetch(this.address, params);
            const body = await res.text();
            const parser = new DOMParser();
            const parsedBody = parser.parseFromString(body, "application/xml");
            const response = parsedBody.querySelector("response");
            return {
                result: response.getAttribute("success") === "true",
                errorCode: response.getAttribute("code"),
                status: parseInt(response.getAttribute("status")) || 0,
                canRetry: true,
            };
        } catch {
            return {
                result: false,
                canRetry: true,
                errorCode: ERROR_CODE_PRINTER_NOT_REACHABLE,
            };
        }
    }

    /**
     * Transform a (potentially colored) canvas into a monochrome raster image.
     * We will use Floyd-Steinberg dithering.
     */
    canvasToRaster(canvas) {
        const imageData = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
        const pixels = imageData.data;
        const width = imageData.width;
        const height = imageData.height;
        const errors = Array.from(Array(width), (_) => Array(height).fill(0));
        const rasterData = new Array(width * height).fill(0);

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let oldColor, newColor;

                // Compute grayscale level. Those coefficients were found online
                // as R, G and B have different impacts on the darkness
                // perception (e.g. pure blue is darker than red or green).
                const idx = (y * width + x) * 4;
                oldColor = pixels[idx] * 0.299 + pixels[idx + 1] * 0.587 + pixels[idx + 2] * 0.114;

                // Propagate the error from neighbor pixels
                oldColor += errors[x][y];
                oldColor = Math.min(255, Math.max(0, oldColor));

                if (oldColor < 128) {
                    // This pixel should be black
                    newColor = 0;
                    rasterData[y * width + x] = 1;
                } else {
                    // This pixel should be white
                    newColor = 255;
                    rasterData[y * width + x] = 0;
                }

                // Propagate the error to the following pixels, based on
                // Floyd-Steinberg dithering.
                const error = oldColor - newColor;
                if (error) {
                    if (x < width - 1) {
                        // Pixel on the right
                        errors[x + 1][y] += (7 / 16) * error;
                    }
                    if (x > 0 && y < height - 1) {
                        // Pixel on the bottom left
                        errors[x - 1][y + 1] += (3 / 16) * error;
                    }
                    if (y < height - 1) {
                        // Pixel below
                        errors[x][y + 1] += (5 / 16) * error;
                    }
                    if (x < width - 1 && y < height - 1) {
                        // Pixel on the bottom right
                        errors[x + 1][y + 1] += (1 / 16) * error;
                    }
                }
            }
        }

        return rasterData.join("");
    }

    /**
     * Base 64 encode a raster image
     */
    encodeRaster(rasterData) {
        let encodedData = "";
        for (let i = 0; i < rasterData.length; i += 8) {
            const sub = rasterData.substr(i, 8);
            encodedData += String.fromCharCode(parseInt(sub, 2));
        }
        return btoa(encodedData);
    }

    /**
     * @override
     */
    getActionError() {
        const printRes = super.getResultsError();
        if (window.location.protocol === "https:") {
            printRes.message.body += _t(
                "If you are on a secure server (HTTPS) please make sure you manually accepted the certificate by accessing %s. ",
                this.url
            );
        }
        return printRes;
    }

    hasStatus(status, attribute) {
        //The status is a bit field
        return (status & attribute) === attribute;
    }

    /**
     * @override
     */
    getResultsError(printResult) {
        const errorCode = printResult.errorCode;
        const status = printResult.status;
        let message;
        // https://download4.epson.biz/sec_pubs/pos/reference_en/epos_print/ref_epos_print_xml_en_xmlforcontrollingprinter_response.html
        if (errorCode === "DeviceNotFound") {
            message = _t(
                "Check the printer configuration for the 'Device ID' setting.\nIt should be set to: local_printer"
            );
        } else if (errorCode === ERROR_CODE_PRINTER_NOT_REACHABLE) {
            message = _t("The printer is not reachable.");
        } else if (errorCode === "EPTR_COVER_OPEN") {
            message = _t("Printer cover is open. Please close it and try again!");
        } else if (
            errorCode === "EPTR_REC_EMPTY" ||
            this.hasStatus(status, STATUS_ROLL_PAPER_HAS_RUN_OUT)
        ) {
            message = _t("It seems that the printer runs out of paper.");
        } else {
            message = _t(
                "The following error code was given by the printer: %s \nTo find more details on the error reason, please search online for: Epson ePoS error %s ",
                errorCode,
                errorCode
            );
        }
        return {
            successful: false,
            errorCode: errorCode,
            status: status,
            message: {
                title: _t("Printing failed"),
                body: message,
            },
            canRetry: printResult.canRetry || false,
        };
    }

    getResultWarningCode(printResult) {
        const status = printResult?.status;
        if (!status) {
            return undefined;
        }
        if (this.hasStatus(status, STATUS_ROLL_PAPER_HAS_ALMOST_RUN_OUT)) {
            return "ROLL_PAPER_HAS_ALMOST_RUN_OUT";
        }
        return undefined;
    }
}
