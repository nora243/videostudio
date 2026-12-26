const urls = {
  gemini: 'https://gemini.google.com/app',
  flow: 'https://labs.google/fx/tools/flow',
  tiktok: 'https://www.tiktok.com/tiktokstudio/upload?from=creator_center&tab=video',
  youtube: 'https://studio.youtube.com/',
  facebook: 'https://www.facebook.com/reels/create'
};

function isServiceUrl(service, value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
    if (service === 'gemini') return url.hostname === 'gemini.google.com';
    if (service === 'flow') {
      return url.hostname === 'flow.google.com' ||
        (url.hostname === 'labs.google' && /^\/fx\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?tools\/flow(?:\/|$)/i.test(url.pathname));
    }
    if (service === 'tiktok') {
      return (url.hostname === 'www.tiktok.com' || url.hostname === 'tiktok.com') &&
        /^\/tiktokstudio(?:\/|$)/i.test(url.pathname);
    }
    if (service === 'youtube') return url.hostname === 'studio.youtube.com';
    if (service === 'facebook') return url.hostname === 'business.facebook.com' || url.hostname === 'www.facebook.com';
    return false;
  } catch { return false; }
}

module.exports = { urls, isServiceUrl };
