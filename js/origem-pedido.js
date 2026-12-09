const OrigemPedido = (() => {
  const channels = ['Instagram', 'Google', 'WhatsApp', 'Facebook', 'TikTok', 'Outro canal'];
  const key = 'petisbar.origemPedido';
  const params = new URLSearchParams(location.search);
  const tagged = params.get('utm_source')?.trim().toLowerCase();
  const sources = new Map(channels.slice(0, -1).map(channel => [channel.toLowerCase(), channel]));
  sources.set('ig', 'Instagram');
  sources.set('wa', 'WhatsApp');
  let captured;
  if (tagged) {
    captured = sources.get(tagged) || 'Outro canal';
  } else if (params.has('gclid') || params.has('gbraid') || params.has('wbraid')) {
    captured = 'Google';
  } else if (document.referrer) {
    try {
      const referrer = new URL(document.referrer);
      const host = referrer.hostname;
      if (referrer.origin !== location.origin) {
        const matches = domain => host === domain || host.endsWith('.' + domain);
        if (matches('instagram.com')) captured = 'Instagram';
        else if (matches('google.com') || matches('google.com.br')) captured = 'Google';
        else if (matches('whatsapp.com') || matches('wa.me')) captured = 'WhatsApp';
        else if (matches('facebook.com') || matches('fb.com')) captured = 'Facebook';
        else if (matches('tiktok.com')) captured = 'TikTok';
        else captured = 'Outro canal';
      }
    } catch {}
  }

  let channel = captured;
  try {
    const stored = sessionStorage.getItem(key);
    if (channels.includes(stored)) channel = stored;
    else if (channel) sessionStorage.setItem(key, channel);
  } catch {}
  return {
    channel,
    resolve(declared, isTable) {
      return channel || (isTable ? 'Mesa QR' : channels.includes(declared) ? declared : 'Sem referência');
    },
  };
})();
