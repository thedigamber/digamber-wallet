(function (hosts, at, css, address) {
  'use strict';
  if (hosts.indexOf(location.hostname) < 0) return;
  if (window.__dvFill) {
    window.__dvFill();
    return;
  }
  var tries = new WeakMap();
  var settled = new WeakSet();
  var waiting = 0;

  function shown(el) {
    var box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  }

  function put(el) {
    var type = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(el, address);
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: address }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new FocusEvent('blur'));
    el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
  }

  function look() {
    waiting = 0;
    if (location.href.indexOf(at) < 0) return;
    var list = document.querySelectorAll(css);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el.disabled || el.readOnly || !shown(el)) continue;
      if (settled.has(el)) return;
      var count = tries.get(el) || 0;
      if (el.value.trim() || count >= 4) {
        settled.add(el);
        return;
      }
      tries.set(el, count + 1);
      put(el);
      waiting = setTimeout(look, 500);
      return;
    }
  }

  function soon() {
    if (!waiting) waiting = setTimeout(look, 250);
  }

  window.__dvFill = soon;
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'disabled'] });
  soon();
})
