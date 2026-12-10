const test = require('node:test');
const assert = require('node:assert/strict');

test('all Auth subjects and templates render the approved RefPro design and no operational configuration', async () => {
  const {buildMailTemplates} = await import('../supabase/mail/templates.mjs');
  const site = 'https://test-refpro.example.invalid/';
  const templates = buildMailTemplates(site);
  const bodies = Object.entries(templates).filter(([field]) => field.startsWith('mailer_templates_'));
  assert.equal(bodies.length, 13);
  assert.equal(Object.keys(templates).length, 26);
  assert.equal(bodies.filter(([, html]) => html.includes('{{ .TokenHash }}')).length, 5);
  for (const [field, html] of bodies) {
    assert.match(templates[field.replace('mailer_templates_', 'mailer_subjects_').replace(/_content$/, '')], /\| RefPro$/);
    assert.ok(html.includes(`src="${site}icon-192.png?v=official-1"`));
    assert.ok(html.includes('Liebe Grüße,<br>Floppo'));
    assert.ok(html.includes('lang="de"'));
    assert.doesNotMatch(html, /🏒|supabase\.co|<script/);
    if (html.includes('{{ .TokenHash }}')) assert.ok(html.includes(`${site}index.html#token_hash={{ .TokenHash }}&amp;type=`));
  }
  assert.ok(templates.mailer_templates_reauthentication_content.includes('{{ .Token }}'));
  assert.throws(() => buildMailTemplates('https://user:password@test-refpro.example.invalid'), /without a path or credentials/);
  assert.throws(() => buildMailTemplates('http://test-refpro.example.invalid'), /HTTPS/);
});
