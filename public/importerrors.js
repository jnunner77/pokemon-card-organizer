/* What the CSV import says when a row can't be saved, or the whole import has to stop.
   A plain script: the page uses window.BinderImportErrors, and the tests load it the same way. */
(function (root) {
  "use strict";

  /* the words for an error's code; `row` is what to import again */
  function why(e, row) {
    switch (e && e.code) {
      case "unavailable": return `the connection dropped. Import ${row} again.`;
      case "forbidden": return "you have view-only access. Ask an administrator if you need to make changes.";
      case "not_granted": case "signin": return `you were signed out. Sign in and import ${row} again.`;
      case "blocked": return `access from your network is temporarily blocked. Import ${row} again later.`;
      case "save_failed": case "quota_exceeded": return `the ledger is full: the server has no room to save. Make room, then import ${row} again.`;
      case "binder": return `its new binder couldn't be created${e.cause?.message ? ` (${e.cause.message.replace(/\.$/, "")})` : ""}. Import ${row} again.`;
      default: return null;
    }
  }
  /* any other error says what the server said */
  function say(start, sep, e, row) {
    const words = why(e, row);
    if (words) return `${start}: ${words}`;
    return e && e.message ? `${start}${sep} ${e.message}` : `${start}: something went wrong. Import ${row} again.`;
  }

  const text = e => say("Not saved", ".", e, "this row");
  const stopText = e => say("The import stopped", ":", e, "the remaining rows");

  root.BinderImportErrors = { text, stopText };
})(typeof window !== "undefined" ? window : globalThis);
