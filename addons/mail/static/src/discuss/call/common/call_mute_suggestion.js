import { CallSuggestionTooltip } from "@mail/discuss/call/common/call_suggestion_tooltip";
import { onChange } from "@mail/utils/common/misc";

import { _t } from "@web/core/l10n/translation";

export function setupMuteSuggestion(store) {
    const rtc = store.env.services["discuss.rtc"];
    const session = rtc.selfSession;
    const popoverService = store.env.services.popover;

    if (!rtc || !session || !popoverService) {
        return () => {};
    }

    let closePopover = null;
    const limiter = createSuggestionLimiter({
        onShow: show,
        onHide: hide,
    });

    onChange(session, "isTalking", () => {
        limiter.notify(session.isMute && session.isTalking);
    });
    onChange(session, ["is_muted", "is_deaf"], () => {
        if (!session.isMute) {
            limiter.reset();
        }
    });

    function show() {
        const target = document.querySelector(".o-discuss-callAction-Mute");
        if (!target) {
            rtc.addCallNotification({
                id: "mute_suggestion",
                text: _t("Are you talking? Your mic is off. Unmute to speak."),
                delay: 4000,
            });
            return;
        }
        closePopover?.();
        closePopover = popoverService.add(
            target,
            CallSuggestionTooltip,
            {
                text: _t("Are you talking? Your mic is off. Click the mic to turn it on."),
                onDismiss: limiter.dismiss,
            },
            { position: "top-middle" }
        );
    }

    function hide() {
        rtc.removeCallNotification("mute_suggestion");
        closePopover?.();
        closePopover = null;
    }

    return function cleanup() {
        limiter.destroy();
        hide();
    };
}

function createSuggestionLimiter({
    onShow,
    onHide,
    config: { armingDelay = 1000, activeDuration = 4000, cooldownDuration = 60000 } = {},
}) {
    let state = "IDLE"; // IDLE | ARMING | ACTIVE | COOLDOWN | DISMISSED | DESTROYED
    let timers = {};

    function clearTimers() {
        Object.values(timers).forEach(clearTimeout);
        timers = {};
    }

    function notify(isActive) {
        if (state === "DESTROYED" || state === "DISMISSED" || state === "COOLDOWN") {
            return;
        }
        if (isActive) {
            if (state === "IDLE") {
                state = "ARMING";
                timers.arming = setTimeout(() => {
                    state = "ACTIVE";
                    onShow();
                    timers.active = setTimeout(() => {
                        onHide();
                        state = "COOLDOWN";
                        timers.cooldown = setTimeout(() => {
                            state = "IDLE";
                        }, cooldownDuration);
                    }, activeDuration);
                }, armingDelay);
            }
        } else {
            if (state === "ARMING") {
                clearTimers();
                state = "IDLE";
            }
        }
    }

    function reset() {
        if (state === "DESTROYED") {
            return;
        }
        clearTimers();
        if (state === "ACTIVE") {
            onHide();
        }
        state = "IDLE";
    }

    function dismiss() {
        if (state === "DESTROYED") {
            return;
        }
        clearTimers();
        if (state === "ACTIVE") {
            onHide();
        }
        state = "DISMISSED";
    }

    function destroy() {
        clearTimers();
        if (state === "ACTIVE") {
            onHide();
        }
        state = "DESTROYED";
    }

    return { notify, reset, dismiss, destroy };
}
