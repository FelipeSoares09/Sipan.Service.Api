import nodemailer from 'nodemailer';

let cachedTransporter = null;

function smtpConfigurado() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function montarConteudo({ nome, token, link, minutos }) {
  const text = [
    `Olá, ${nome || 'usuário'}!`,
    '',
    'Recebemos um pedido para redefinir a senha da sua conta no SIPAN.',
    `Token de recuperação: ${token}`,
    `Ou abra o link (válido por cerca de ${minutos} minutos):`,
    link,
    '',
    'Se você não solicitou isso, ignore este e-mail.',
  ].join('\n');

  const html = `
      <div style="font-family: Arial, sans-serif; color: #222; line-height: 1.5;">
        <h2 style="color: #16744a;">Recuperação de senha — SIPAN</h2>
        <p>Olá, <strong>${nome || 'usuário'}</strong>!</p>
        <p>Recebemos um pedido para redefinir a senha da sua conta.</p>
        <p>
          <a href="${link}"
             style="display:inline-block;padding:10px 16px;background:#16744a;color:#fff;text-decoration:none;border-radius:6px;">
            Redefinir senha
          </a>
        </p>
        <p style="font-size: 14px; color: #555;">
          Ou use o token: <code style="background:#f3f3f3;padding:2px 6px;">${token}</code>
        </p>
        <p style="font-size: 13px; color: #777;">
          O link expira em cerca de ${minutos} minutos. Se você não solicitou, ignore este e-mail.
        </p>
      </div>
    `;

  return { text, html };
}

/**
 * Cria transporter SMTP (env) ou Ethereal (dev).
 * @returns {Promise<{ transporter: import('nodemailer').Transporter, modo: 'smtp' | 'ethereal' }>}
 */
export async function getMailTransporter() {
  if (cachedTransporter) return cachedTransporter;

  if (smtpConfigurado()) {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
    cachedTransporter = { transporter, modo: 'smtp' };
    return cachedTransporter;
  }

  const testAccount = await nodemailer.createTestAccount();
  const transporter = nodemailer.createTransport({
    host: testAccount.smtp.host,
    port: testAccount.smtp.port,
    secure: testAccount.smtp.secure,
    auth: {
      user: testAccount.user,
      pass: testAccount.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  cachedTransporter = { transporter, modo: 'ethereal' };
  console.log(
    '[mail] SMTP não configurado — usando Ethereal (dev). Conta:',
    testAccount.user
  );
  return cachedTransporter;
}

/**
 * Envia e-mail de recuperação. Se SMTP/Ethereal falhar, faz fallback em console
 * e devolve o token para o front (fluxo local continua funcionando).
 * @param {{ para: string, nome: string, token: string }} opts
 */
export async function enviarEmailRecuperacaoSenha({ para, nome, token }) {
  const webUrl = (process.env.WEB_APP_URL || 'http://localhost:5173').replace(/\/$/, '');
  const link = `${webUrl}/esqueci-senha?token=${encodeURIComponent(token)}`;
  const minutos = Math.round(Number(process.env.RESET_TTL_MS || 60 * 60 * 1000) / 60000) || 60;
  const from =
    process.env.SMTP_FROM ||
    process.env.SMTP_USER ||
    '"SIPAN / APAC" <nao-responda@sipan.local>';
  const { text, html } = montarConteudo({ nome, token, link, minutos });

  try {
    const { transporter, modo } = await getMailTransporter();
    const info = await transporter.sendMail({
      from,
      to: para,
      subject: 'SIPAN — recuperação de senha',
      text,
      html,
    });

    const previewUrl = nodemailer.getTestMessageUrl(info);
    if (previewUrl) {
      console.log('[mail] Pré-visualização Ethereal:', previewUrl);
    }

    return {
      messageId: info.messageId,
      modo,
      previewUrl: previewUrl || null,
      tokenParaFront: modo !== 'smtp',
    };
  } catch (err) {
    console.warn('[mail] Envio falhou, usando fallback local:', err.message);
    console.log('---------- e-mail de recuperação (fallback) ----------');
    console.log(`Para: ${para}`);
    console.log(`Token: ${token}`);
    console.log(`Link: ${link}`);
    console.log('------------------------------------------------------');

    // Limpa cache para tentar SMTP/Ethereal de novo na próxima
    cachedTransporter = null;

    return {
      messageId: null,
      modo: 'console',
      previewUrl: null,
      tokenParaFront: true,
      aviso:
        'Não foi possível enviar o e-mail agora. Continue com o token abaixo para redefinir a senha.',
    };
  }
}
