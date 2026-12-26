'use strict';

/** Letters to organizers, sent through Resend (https://resend.com/docs/api-reference/emails/send-email). */

const FROM = 'Telemark Judging <no-reply@telemark.one>';

/** send({ to, subject, text, html }), or null when no key is set. */
function mailer({ key, from }) {
  if (!key) return null;
  return async ({ to, subject, text, html }) => {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: from || FROM, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`mail service answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  };
}

const RESET = {
  en: ['A new password for Telemark Judging', 'You asked for a new password. Press the button and choose it.', 'Choose a new password', 'The link works for one hour and only once. If you did not ask for it, ignore this letter: your password stays the same.'],
  ka: ['ახალი პაროლი: Telemark Judging', 'თქვენ ახალი პაროლი მოითხოვეთ. დააჭირეთ ღილაკს და აირჩიეთ.', 'ახალი პაროლის არჩევა', 'ლინკი ერთი საათი მუშაობს და მხოლოდ ერთხელ. თუ თქვენ არ მოგითხოვიათ, წერილს ყურადღება ნუ მიაქცევთ: პაროლი არ შეიცვლება.'],
  ru: ['Новый пароль для Telemark Judging', 'Вы запросили новый пароль. Нажмите кнопку и выберите его.', 'Выбрать новый пароль', 'Ссылка действует один час и только один раз. Если вы её не запрашивали, не обращайте внимания на письмо: пароль останется прежним.'],
};

function resetLetter(link, lang) {
  const [subject, intro, button, note] = RESET[lang] || RESET.en;
  return {
    subject,
    text: `${intro}\n\n${link}\n\n${note}\n`,
    html: `<div style="max-width:480px;margin:0 auto;padding:32px 20px;font:16px/1.5 Arial,sans-serif;color:#152a5e">
<p style="margin:0 0 28px;font-size:22px;font-weight:bold">telemark <span style="color:#d9155a">judging</span></p>
<p style="margin:0 0 24px">${intro}</p>
<p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;padding:14px 24px;background:#3157b0;color:#ffffff;border-radius:8px;font-weight:bold;text-decoration:none">${button}</a></p>
<p style="margin:0 0 24px;color:#53648f;font-size:14px">${note}</p>
<p style="margin:0;color:#53648f;font-size:13px;word-break:break-all">${link}</p></div>`,
  };
}

module.exports = { mailer, resetLetter };
