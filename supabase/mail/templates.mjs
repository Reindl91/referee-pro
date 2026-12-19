const templates = {
  confirmation: {
    title: 'Bestätige deine E-Mail-Adresse',
    paragraphs: ['Schön, dass du bei RefPro dabei bist! Bestätige bitte kurz deine E-Mail-Adresse. Danach kannst du dich anmelden. Falls dein Zugang noch auf Freigabe wartet, siehst du das direkt in der App.', 'Falls du dich nicht angemeldet hast, kannst du diese Mail ignorieren.'],
    link: ['E-Mail-Adresse bestätigen', 'signup']
  },
  recovery: {
    title: 'Ein neues Passwort für RefPro',
    paragraphs: ['Du hast ein neues Passwort angefordert. Öffne RefPro über den Button und bestätige dort den Link. Danach kannst du dir ein neues Passwort aussuchen.', 'Falls die Anfrage nicht von dir kam, kannst du diese Mail ignorieren. Dein bisheriges Passwort bleibt gültig.'],
    link: ['Passwort zurücksetzen', 'recovery']
  },
  invite: {
    title: 'Du bist zu RefPro eingeladen',
    paragraphs: ['Ich habe dir einen Zugang zu RefPro vorbereitet. Öffne die Einladung und bestätige sie in der App. Danach kannst du dein eigenes Passwort festlegen.', 'Falls du keine Einladung erwartet hast, frag mich gern kurz.'],
    link: ['Einladung annehmen', 'invite']
  },
  magic_link: {
    title: 'Dein Anmeldelink für RefPro',
    paragraphs: ['Hier ist dein Anmeldelink. Öffne RefPro und bestätige dort die Anmeldung. Der Link funktioniert nur einmal.', 'Falls du keinen Anmeldelink angefordert hast, kannst du die Mail ignorieren.'],
    link: ['Bei RefPro anmelden', 'magiclink']
  },
  email_change: {
    title: 'Bestätige deine neue E-Mail-Adresse',
    paragraphs: ['Du möchtest die E-Mail-Adresse für dein RefPro-Konto ändern. Bestätige die Änderung in der App. Falls du zwei Mails dafür bekommst, bestätige beide Links.', 'Falls du die Änderung nicht angefordert hast, melde dich bitte bei mir.'],
    link: ['Adressänderung bestätigen', 'email_change']
  },
  reauthentication: {
    title: 'Dein Bestätigungscode für RefPro',
    paragraphs: ['RefPro braucht für deinen aktuellen Schritt noch eine kurze Bestätigung. Gib den Code unten direkt in der App ein und behalte ihn für dich.'],
    code: true
  },
  password_changed_notification: {
    title: 'Dein Passwort wurde geändert',
    paragraphs: ['Das Passwort für dein RefPro-Konto wurde gerade geändert. Wenn du das selbst warst, ist alles in Ordnung.', 'Falls nicht, setz dein Passwort über die Anmeldeseite zurück und melde dich bitte bei mir.']
  },
  email_changed_notification: {
    title: 'Deine E-Mail-Adresse wurde geändert',
    paragraphs: ['Die E-Mail-Adresse für dein RefPro-Konto wurde geändert. Wenn du das selbst warst, brauchst du nichts zu tun.', 'Falls die Änderung nicht von dir kam, melde dich bitte direkt bei mir.']
  },
  phone_changed_notification: {
    title: 'Deine Telefonnummer wurde geändert',
    paragraphs: ['Die Telefonnummer in deinem RefPro-Konto wurde geändert. Wenn du das selbst warst, brauchst du nichts zu tun.', 'Falls du die Nummer nicht geändert hast, melde dich bitte direkt bei mir.']
  },
  mfa_factor_enrolled_notification: {
    title: 'Neue Sicherheitsmethode für dein Konto',
    paragraphs: ['Für dein RefPro-Konto wurde eine zusätzliche Methode zur Bestätigung der Anmeldung eingerichtet.', 'Falls du sie nicht selbst eingerichtet hast, melde dich bitte direkt bei mir.']
  },
  mfa_factor_unenrolled_notification: {
    title: 'Eine Sicherheitsmethode wurde entfernt',
    paragraphs: ['Aus deinem RefPro-Konto wurde eine Methode zur zusätzlichen Bestätigung der Anmeldung entfernt.', 'Falls du das nicht selbst warst, melde dich bitte direkt bei mir.']
  },
  identity_linked_notification: {
    title: 'Neue Anmeldemethode für RefPro',
    paragraphs: ['Mit deinem RefPro-Konto wurde eine weitere Anmeldemethode verknüpft.', 'Falls du sie nicht selbst hinzugefügt hast, melde dich bitte direkt bei mir.']
  },
  identity_unlinked_notification: {
    title: 'Eine Anmeldemethode wurde entfernt',
    paragraphs: ['Eine Anmeldemethode wurde von deinem RefPro-Konto getrennt.', 'Falls du das nicht selbst warst, melde dich bitte direkt bei mir.']
  }
};

const escape = text => text.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

function render({title, paragraphs, link, code}, site) {
  const button = link ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0"><tr><td bgcolor="#1756b8" style="border-radius:8px;mso-padding-alt:13px 20px"><a href="${site}index.html#token_hash={{ .TokenHash }}&amp;type=${link[1]}" style="display:inline-block;padding:13px 20px;color:#ffffff;background-color:#1756b8;border-radius:8px;text-decoration:none;font-weight:bold">${escape(link[0])}</a></td></tr></table>` : '';
  const verificationCode = code ? '<p style="display:inline-block;margin:16px 0;padding:12px 20px;background:#eaf1ff;color:#113f94;border-radius:8px;font-size:26px;font-weight:bold;letter-spacing:5px">{{ .Token }}</p>' : '';
  return `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title></head>
<body style="margin:0;padding:0;background:#edf2f8;color:#182538;font-family:Arial,sans-serif;font-size:16px;line-height:1.55">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #d5dfec;border-radius:14px">
<tr><td style="padding:24px 28px;border-bottom:1px solid #d5dfec"><img src="${site}icon-192.png?v=official-1" width="56" height="56" alt="RefPro" style="display:block;border:0;border-radius:10px"></td></tr>
<tr><td style="padding:24px 28px 32px">
<h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;color:#12366d">${escape(title)}</h1>
<p>Servus!</p>
<p>${escape(paragraphs[0])}</p>
${button}${verificationCode}
${paragraphs.slice(1).map(text => `<p>${escape(text)}</p>`).join('\n')}
<p style="margin:24px 0 0">Liebe Grüße,<br>Floppo</p>
${site==='https://ref-pro.de/' ? '<p>Bei Fragen erreichst du mich unter <a href="mailto:kontakt@ref-pro.de">kontakt@ref-pro.de</a>. Bitte sende keine Passwörter oder Anmeldelinks.</p>' : ''}
</td></tr></table></td></tr></table></body></html>`;
}

export function buildMailTemplates(siteURL) {
  const url = new URL(siteURL);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Mail templates require an HTTPS site URL without a path or credentials.');
  }
  return Object.fromEntries(Object.entries(templates).flatMap(([name, template]) => [
    [`mailer_subjects_${name}`, `${template.title} | RefPro`],
    [`mailer_templates_${name}_content`, render(template, url.href)]
  ]));
}
