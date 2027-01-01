(function () {
  const form = document.getElementById('contact-form');
  if (!form) return;

  // Adresse qui reçoit les messages : soit le webhook Discord (actuel),
  // soit l'URL de ton relais anti-spam Cloudflare (recommandé, voir worker.js).
  const ENDPOINT = 'https://discord.com/api/webhooks/1538843387770175531/5CnJuRGNrI0golRgZrrn6kSjM77ar12q03EQx9iQ1QdqHva2popVwIWGiQ9l2ahnTcIi';

  // Clé de site Cloudflare Turnstile (publique). Laisser vide pour ne pas l'utiliser.
  const TURNSTILE_SITE_KEY = '';

  // Ton identifiant Discord, utilisé pour te mentionner dans le message reçu.
  const DISCORD_USER_ID = '1132771221604421682';

  const isFrench = document.documentElement.lang === 'fr';
  const messages = isFrench
    ? {
        sending: 'Envoi en cours...',
        success: 'Message envoyé ! Je vous répondrai dès que possible.',
        error: 'Le message n\'a pas pu être envoyé. Réessaie plus tard, ou contacte-moi directement sur Discord.',
        cooldown: 'Merci de patienter un peu avant d\'envoyer un nouveau message.',
        tooFast: 'C\'était très rapide ! Patiente quelques secondes puis réessaie.',
        tooShort: 'Ton message est trop court, donne un peu plus de détails.',
        tooManyLinks: 'Merci de ne pas mettre plus de 2 liens dans ton message.',
        duplicate: 'Ce message a déjà été envoyé.',
        daily: 'Tu as atteint la limite de messages pour aujourd\'hui.',
        captcha: 'Merci de valider la vérification anti-robot.',
      }
    : {
        sending: 'Sending...',
        success: 'Message sent! I\'ll get back to you as soon as possible.',
        error: 'The message could not be sent. Please try again later, or contact me directly on Discord.',
        cooldown: 'Please wait a bit before sending another message.',
        tooFast: 'That was very quick! Wait a few seconds and try again.',
        tooShort: 'Your message is too short, please add a few details.',
        tooManyLinks: 'Please include no more than 2 links in your message.',
        duplicate: 'This message has already been sent.',
        daily: 'You\'ve reached the message limit for today.',
        captcha: 'Please complete the anti-bot check.',
      };

  const statusEl = document.getElementById('form-status');
  const nameInput = document.getElementById('cf-name');
  const contactInput = document.getElementById('cf-contact');
  const messageInput = document.getElementById('cf-message');
  const honeypot = document.getElementById('cf-website');
  const submitBtn = form.querySelector('button[type="submit"]');

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.classList.remove('is-success', 'is-error');
    if (kind) statusEl.classList.add(kind);
  }

  /* ---------- Protections anti-spam côté visiteur ---------- */
  const MIN_FILL_MS = 4000;        // temps minimal avant envoi
  const COOLDOWN_MS = 2 * 60000;   // délai entre deux messages
  const MAX_PER_DAY = 3;
  const pageLoadedAt = Date.now();

  function readHistory() {
    try {
      const list = JSON.parse(localStorage.getItem('contactHistory') || '[]');
      return list.filter(function (e) { return Date.now() - e.time < 86400000; });
    } catch (e) {
      return [];
    }
  }

  function remember(message) {
    try {
      const list = readHistory();
      list.push({ time: Date.now(), message: message });
      localStorage.setItem('contactHistory', JSON.stringify(list));
    } catch (e) { /* stockage indisponible : on ignore */ }
  }

  function spamReason(message) {
    const history = readHistory();
    const last = history[history.length - 1];
    if (Date.now() - pageLoadedAt < MIN_FILL_MS) return messages.tooFast;
    if (message.length < 10) return messages.tooShort;
    if ((message.match(/https?:\/\/|www\./gi) || []).length > 2) return messages.tooManyLinks;
    if (history.some(function (e) { return e.message === message; })) return messages.duplicate;
    if (history.length >= MAX_PER_DAY) return messages.daily;
    if (last && Date.now() - last.time < COOLDOWN_MS) return messages.cooldown;
    return null;
  }

  /* ---------- Turnstile (seulement si une clé est renseignée) ---------- */
  let captchaToken = '';
  let captchaId = null;

  if (TURNSTILE_SITE_KEY) {
    const box = document.createElement('div');
    box.className = 'form-field';
    form.insertBefore(box, submitBtn);
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = function () {
      captchaId = window.turnstile.render(box, {
        sitekey: TURNSTILE_SITE_KEY,
        callback: function (token) { captchaToken = token; },
        'expired-callback': function () { captchaToken = ''; },
      });
    };
    document.head.appendChild(script);
  }

  function resetCaptcha() {
    captchaToken = '';
    if (captchaId !== null) window.turnstile.reset(captchaId);
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();

    // Piège anti-bot : un vrai visiteur ne remplit jamais ce champ caché.
    if (honeypot && honeypot.value.trim() !== '') {
      form.reset();
      setStatus(messages.success, 'is-success');
      return;
    }

    if (!nameInput.value.trim() || !contactInput.value.trim() || !messageInput.value.trim()) {
      return;
    }

    const name = nameInput.value.trim();
    const contact = contactInput.value.trim();
    const message = messageInput.value.trim();

    const reason = spamReason(message);
    if (reason) {
      setStatus(reason, 'is-error');
      return;
    }
    if (TURNSTILE_SITE_KEY && !captchaToken) {
      setStatus(messages.captcha, 'is-error');
      return;
    }

    // Un email cliquable (mailto:), sinon un pseudo Discord préfixé par @.
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const contactFormatted = emailPattern.test(contact)
      ? '[' + contact + '](mailto:' + contact + ')'
      : (contact.charAt(0) === '@' ? contact : '@' + contact);

    submitBtn.disabled = true;
    setStatus(messages.sending, null);

    // Webhook Discord : message mis en forme ici. Relais : champs bruts, le relais met en forme.
    const payload = ENDPOINT.indexOf('https://discord.com/') === 0
      ? {
          content: '<@' + DISCORD_USER_ID + '> New message from the website!',
          embeds: [{
            color: 3001809,
            fields: [
              { name: 'From', value: name.slice(0, 256) },
              { name: 'Contact', value: contactFormatted.slice(0, 1024) },
              { name: 'Message', value: message.slice(0, 1024) },
            ],
            timestamp: new Date().toISOString(),
          }],
          allowed_mentions: { parse: [], users: [DISCORD_USER_ID] },
        }
      : { name: name, contact: contactFormatted, message: message, token: captchaToken };

    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
      .then(function (response) {
        submitBtn.disabled = false;
        resetCaptcha();
        if (response.ok) {
          remember(message);
          form.reset();
          setStatus(messages.success, 'is-success');
        } else {
          setStatus(messages.error, 'is-error');
        }
      })
      .catch(function () {
        submitBtn.disabled = false;
        resetCaptcha();
        setStatus(messages.error, 'is-error');
      });
  });
})();
