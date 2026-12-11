// "Ilovani o'rnatish" tugmasi: Android/Chrome'da bir bosishda, iPhone'da yo'riqnoma.
{
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const box = document.getElementById('install');
  const btn = document.getElementById('installBtn');
  const hint = document.getElementById('installHint');
  let deferred = null;
  let dismissed = false;
  try { dismissed = localStorage.getItem('installDismissed') === '1'; } catch {}
  if (box && !standalone && !dismissed) {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; box.classList.remove('hidden'); });
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
    if (ios) {
      box.classList.remove('hidden');
      btn.classList.add('hidden');
      hint.textContent = 'Ilova qilib saqlash: pastdagi «Ulashish» (□↑) tugmasini bosing va «Asosiy ekranga» (Add to Home Screen) ni tanlang.';
    }
    btn.addEventListener('click', async () => {
      if (!deferred) return;
      deferred.prompt();
      await deferred.userChoice.catch(() => {});
      deferred = null;
      box.classList.add('hidden');
    });
    document.getElementById('installClose').addEventListener('click', () => {
      box.classList.add('hidden');
      try { localStorage.setItem('installDismissed', '1'); } catch {}
    });
    window.addEventListener('appinstalled', () => box.classList.add('hidden'));
  }
}
