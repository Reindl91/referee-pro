globalThis.RP17Dialog = (() => {
  const dialog = $('#modal');
  let initial, outsideStart = false;

  function state() {
    const controls = [...dialog.querySelectorAll('form input, form select, form textarea')];
    return JSON.stringify([controls.map(control => [control.name, control.type === 'file' ?
      [...control.files].map(file => [file.name, file.size, file.lastModified]) :
      ['radio','checkbox'].includes(control.type) ? control.checked :
      control.multiple ? [...control.selectedOptions].map(option => option.value) : control.value]),
      [...dialog.querySelectorAll('#pickedDocs15 p')].map(row => row.textContent)]);
  }

  function show(content) {
    dialog.innerHTML = content;
    const heading = dialog.querySelector('h2');
    if (heading) {
      heading.id ||= 'rp17-dialog-title';
      dialog.setAttribute('aria-labelledby', heading.id);
    } else dialog.removeAttribute('aria-labelledby');
    if (!dialog.open) dialog.showModal();
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
    }
    dialog.scrollTop = 0;
    initial = state();
  }

  const confirmDiscard = () => state() === initial || confirm('Ungespeicherte Änderungen verwerfen?');

  function dismiss() {
    if (dialog.open && confirmDiscard()) closeModal();
  }

  const outside = event => {
    const {left, top, right, bottom} = dialog.getBoundingClientRect();
    return event.target === dialog && (event.clientX < left || event.clientX > right ||
      event.clientY < top || event.clientY > bottom);
  };
  dialog.addEventListener('pointerdown', event => { outsideStart = outside(event); });
  dialog.addEventListener('click', event => {
    if (outsideStart && outside(event)) dismiss();
    outsideStart = false;
  });
  dialog.addEventListener('click', event => {
    const trigger = event.target.closest('button');
    if (/^closeModal\(\)/.test(trigger?.getAttribute('onclick') || '') && !confirmDiscard()) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  },true);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  document.addEventListener('click', event => {
    document.querySelectorAll('details[data-dismiss-menu][open]').forEach(menu => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || dialog.open || event.defaultPrevented) return;
    document.querySelectorAll('details[data-dismiss-menu][open]').forEach(menu => {
      menu.open = false;
      if (menu.contains(document.activeElement)) menu.querySelector('summary')?.focus();
    });
  });
  return {show, dismiss, confirmDiscard, reset: () => { initial = state(); }};
})();
show = RP17Dialog.show;
