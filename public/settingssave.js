/* What Settings' Save writes to settings/main: only what was changed in the dialog, over the
   settings as they are now, so a dialog left open doesn't undo a daily rate update or someone
   else's switch.
   A plain script: the page uses window.BinderSettingsSave, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* settings: as they are now. opened and form: {rate: the rate box's text, scales: the switch},
     when the dialog opened and now. Returns {error} for a rate that can't be used, {next: null}
     when nothing changed, or {next, message}: what to save and what to say once it is. */
  function plan(settings, opened, form) {
    const rate = parseFloat(form.rate);
    if (!(rate > 0)) return { error: "Enter a rate like 1.37." };
    const rateChanged = form.rate !== opened.rate, scalesChanged = form.scales !== opened.scales;
    if (!rateChanged && !scalesChanged) return { next: null };
    const next = { ...settings };
    if (rateChanged) next.usdToCad = rate;
    if (scalesChanged) next.scaleByCondition = form.scales;
    return { next, message: scalesChanged ? "Settings saved" : "Rate saved" };
  }

  root.BinderSettingsSave = { plan };
})(typeof window !== "undefined" ? window : globalThis);
