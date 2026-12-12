type Device = 'ipad' | 'duo' | 'phone';

export function getBrowserLayout(
  device: Device,
  tab: 'home' | 'nodes',
  width: number,
  height: number,
) {
  const isPad = device === 'ipad';
  const split =
    width > height && (isPad ? width >= 768 && height >= 480 : device === 'duo' && width >= 700);

  // iPad keeps the same list mounted when the window is resized or rotated.
  const showBrowser = isPad || split;
  const primaryWidth =
    tab === 'home'
      ? Math.min(isPad ? 440 : 420, Math.max(300, Math.round(width * (isPad ? 0.38 : 0.42))))
      : Math.min(360, Math.max(270, Math.round(width * (isPad ? 0.32 : 0.36))));

  return { isPad, split, showBrowser, primaryWidth };
}
