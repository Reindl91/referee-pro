RP17.boot().catch(error => {
  const panel = document.querySelector('#main');
  const message = document.createElement('p');
  message.textContent = 'RefPro konnte nicht gestartet werden. ' + error.message;
  panel.replaceChildren(message);
});
