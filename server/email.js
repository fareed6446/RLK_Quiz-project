import nodemailer from 'nodemailer'

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function configured(env, recipient) {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS && recipient)
}

function createTransporter(env) {
  const port = Number(env.SMTP_PORT || 587)
  const secure = String(env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port,
    secure,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000,
  })
}

export async function sendAttemptResultEmail({ attempt, quiz, env = process.env, pdf = null }) {
  const recipient = String(attempt.email || '').trim()
  if (!configured(env, recipient)) return { sent: false, configured: false }

  const transporter = createTransporter(env)

  const title = quiz.title?.trim() || quiz.materialName?.replace(/\.[^.]+$/, '') || 'RLKG Exams assessment'
  const terminated = attempt.status === 'terminated'
  const score = `${attempt.score ?? 0}%${terminated ? ' (questions answered before the exam ended)' : ''}`
  const status = terminated ? `Ended early${attempt.terminationReason ? `: ${attempt.terminationReason}` : ' by the security check'}` : 'Submitted successfully'
  const subject = `${title} — ${terminated ? 'assessment ended' : 'result'} for ${attempt.name || 'student'}`
  const text = [
    `Hello ${attempt.name || 'student'},`,
    '',
    `Your result for "${title}" is ready.`,
    `Status: ${status}`,
    `Score: ${score}`,
    attempt.mcqCorrect != null ? `Multiple-choice correct: ${attempt.mcqCorrect}` : '',
    attempt.writtenScore != null ? `Concept-answer score: ${attempt.writtenScore}%` : '',
    '',
    terminated
      ? `Reason: ${attempt.terminationReason || 'The quiz window or tab changed.'}`
      : 'Thank you for completing the assessment.',
  ].filter(Boolean).join('\n')

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#17324d">
      <h2>${escapeHtml(title)}</h2>
      <p>Hello ${escapeHtml(attempt.name || 'student')},</p>
      <p>Your assessment result is ready.</p>
      <table style="border-collapse:collapse;width:100%;margin:20px 0">
        <tr><td style="padding:10px;border:1px solid #d8e2ea"><strong>Status</strong></td><td style="padding:10px;border:1px solid #d8e2ea">${escapeHtml(status)}</td></tr>
        <tr><td style="padding:10px;border:1px solid #d8e2ea"><strong>Score</strong></td><td style="padding:10px;border:1px solid #d8e2ea">${escapeHtml(score)}</td></tr>
        ${attempt.mcqCorrect != null ? `<tr><td style="padding:10px;border:1px solid #d8e2ea"><strong>Multiple-choice correct</strong></td><td style="padding:10px;border:1px solid #d8e2ea">${escapeHtml(attempt.mcqCorrect)}</td></tr>` : ''}
        ${attempt.writtenScore != null ? `<tr><td style="padding:10px;border:1px solid #d8e2ea"><strong>Concept-answer score</strong></td><td style="padding:10px;border:1px solid #d8e2ea">${escapeHtml(attempt.writtenScore)}%</td></tr>` : ''}
      </table>
      ${terminated ? `<p><strong>Security note:</strong> ${escapeHtml(attempt.terminationReason || 'The quiz window or tab changed.')}</p>` : '<p>Thank you for completing the assessment.</p>'}
      <p style="color:#718096;font-size:12px">Sent by RLKG Exams · Rashid Latif Khan Group</p>
    </div>
  `

  const pdfNote = pdf
    ? pdf.released
      ? 'Your full checked paper (with correct answers) is attached as a PDF.'
      : 'Your checked paper is attached as a PDF. Correct answers are added after the exam session ends.'
    : ''
  await transporter.sendMail({
    from: env.MAIL_FROM || env.SMTP_USER,
    to: recipient,
    subject,
    text: pdfNote ? `${text}\n\n${pdfNote}` : text,
    html: pdfNote ? html.replace('</div>', `<p>${escapeHtml(pdfNote)}</p></div>`) : html,
    attachments: pdf ? [{ filename: pdf.filename, content: pdf.content, contentType: 'application/pdf' }] : [],
  })
  return { sent: true, configured: true }
}

export async function sendStudentVerificationEmail({ student, quiz, code, env = process.env }) {
  const recipient = String(student.email || '').trim()
  if (!configured(env, recipient)) return { sent: false, configured: false }
  const title = quiz.title?.trim() || 'RLKG Exams assessment'
  const subject = `Your verification code for ${title}`
  const text = `Hello ${student.name},\n\nYour verification code for "${title}" is: ${code}\n\nThis code expires in 10 minutes. If you did not request this code, ignore this email.`
  const html = `<div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;color:#17324d"><h2>${escapeHtml(title)}</h2><p>Hello ${escapeHtml(student.name)},</p><p>Your verification code is:</p><p style="font-size:30px;letter-spacing:8px;font-weight:700">${escapeHtml(code)}</p><p>This code expires in 10 minutes. If you did not request it, ignore this email.</p><p style="color:#718096;font-size:12px">Sent by RLKG Exams · Rashid Latif Khan Group</p></div>`
  await createTransporter(env).sendMail({
    from: env.MAIL_FROM || env.SMTP_USER,
    to: recipient,
    subject,
    text,
    html,
  })
  return { sent: true, configured: true }
}
