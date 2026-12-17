/**
 * The drawn avatars (Animals and Faces), as small SVG pictures. Drawn by the app so they look the
 * same on every phone. Each is a 64×64 picture on its own background colour.
 */

const EYE = '#2b1d14';

function eyes(y = 30, dx = 7, r = 2.6): string {
  const l = 32 - dx;
  const rt = 32 + dx;
  return (
    `<circle cx="${l}" cy="${y}" r="${r}" fill="${EYE}"/><circle cx="${rt}" cy="${y}" r="${r}" fill="${EYE}"/>` +
    `<circle cx="${l + 0.9}" cy="${y - 0.9}" r="0.9" fill="#fff"/><circle cx="${rt + 0.9}" cy="${y - 0.9}" r="0.9" fill="#fff"/>`
  );
}
function smile(y = 38, w = 4, stroke = EYE): string {
  return `<path d="M${32 - w} ${y} Q32 ${y + 3.5} ${32 + w} ${y}" stroke="${stroke}" stroke-width="1.8" fill="none" stroke-linecap="round"/>`;
}
function cheeks(y = 36, dx = 11): string {
  return `<circle cx="${32 - dx}" cy="${y}" r="2.6" fill="#f28c8c" opacity="0.55"/><circle cx="${32 + dx}" cy="${y}" r="2.6" fill="#f28c8c" opacity="0.55"/>`;
}

export interface Drawing {
  /** Shown to screen readers and as the picker's label. */
  label: string;
  bg: string;
  art: string;
}

export const ANIMALS: Record<string, Drawing> = {
  cat: {
    label: 'Cat', bg: '#efe0b8',
    art: '<path d="M17 24 L19 9 L29 18 Z M47 24 L45 9 L35 18 Z" fill="#e8a55a"/><circle cx="32" cy="34" r="17" fill="#e8a55a"/>' +
      eyes(31) + '<path d="M30.5 36 h3 l-1.5 2 z" fill="#c0504d"/>' + smile(39, 3) + cheeks(37) +
      '<path d="M12 35h8M12 39h8M44 35h8M44 39h8" stroke="#8a5a2b" stroke-width="1.2" stroke-linecap="round"/>',
  },
  dog: {
    label: 'Dog', bg: '#c9dcd3',
    art: '<ellipse cx="17" cy="30" rx="7" ry="12" fill="#8a5a2b"/><ellipse cx="47" cy="30" rx="7" ry="12" fill="#8a5a2b"/>' +
      '<circle cx="32" cy="33" r="16" fill="#d6a46b"/><ellipse cx="32" cy="40" rx="8" ry="6" fill="#f3dcc0"/>' +
      eyes(30) + '<ellipse cx="32" cy="37" rx="3" ry="2.2" fill="#2b1d14"/>' + smile(41, 3),
  },
  fox: {
    label: 'Fox', bg: '#e4cbcb',
    art: '<path d="M14 18 L22 30 L28 22 Z M50 18 L42 30 L36 22 Z" fill="#d9622b"/>' +
      '<path d="M14 26 Q32 10 50 26 Q46 46 32 50 Q18 46 14 26 Z" fill="#e2702f"/>' +
      '<path d="M18 33 Q32 54 46 33 Q40 44 32 46 Q24 44 18 33 Z" fill="#fff4ea"/>' +
      eyes(31, 8, 2.4) + '<circle cx="32" cy="41" r="2.4" fill="#2b1d14"/>',
  },
  panda: {
    label: 'Panda', bg: '#d8cfe6',
    art: '<circle cx="19" cy="20" r="6" fill="#2b2b2b"/><circle cx="45" cy="20" r="6" fill="#2b2b2b"/>' +
      '<circle cx="32" cy="34" r="17" fill="#fafafa"/>' +
      '<ellipse cx="25" cy="32" rx="4.5" ry="5.5" fill="#2b2b2b" transform="rotate(-20 25 32)"/>' +
      '<ellipse cx="39" cy="32" rx="4.5" ry="5.5" fill="#2b2b2b" transform="rotate(20 39 32)"/>' +
      '<circle cx="25.5" cy="31" r="1.6" fill="#fff"/><circle cx="38.5" cy="31" r="1.6" fill="#fff"/>' +
      '<ellipse cx="32" cy="39" rx="2.6" ry="1.8" fill="#2b2b2b"/>' + smile(42, 3) + cheeks(39),
  },
  bear: {
    label: 'Bear', bg: '#efe0b8',
    art: '<circle cx="19" cy="20" r="6" fill="#8a5a2b"/><circle cx="45" cy="20" r="6" fill="#8a5a2b"/>' +
      '<circle cx="19" cy="20" r="3" fill="#c48a55"/><circle cx="45" cy="20" r="3" fill="#c48a55"/>' +
      '<circle cx="32" cy="34" r="17" fill="#a06a3b"/><ellipse cx="32" cy="40" rx="8" ry="6" fill="#e3c19a"/>' +
      eyes(30) + '<ellipse cx="32" cy="37.5" rx="3" ry="2" fill="#2b1d14"/>' + smile(41.5, 2.6),
  },
  frog: {
    label: 'Frog', bg: '#c9dcd3',
    art: '<circle cx="22" cy="20" r="7" fill="#6cbf5f"/><circle cx="42" cy="20" r="7" fill="#6cbf5f"/>' +
      '<ellipse cx="32" cy="36" rx="20" ry="15" fill="#6cbf5f"/>' +
      '<circle cx="22" cy="20" r="4.4" fill="#fff"/><circle cx="42" cy="20" r="4.4" fill="#fff"/>' +
      '<circle cx="23" cy="20.5" r="2.4" fill="#2b1d14"/><circle cx="41" cy="20.5" r="2.4" fill="#2b1d14"/>' +
      '<path d="M22 38 Q32 46 42 38" stroke="#2b1d14" stroke-width="1.9" fill="none" stroke-linecap="round"/>' + cheeks(37),
  },
  owl: {
    label: 'Owl', bg: '#c5d3e3',
    art: '<path d="M16 16 L22 24 L26 16 Z M48 16 L42 24 L38 16 Z" fill="#7a5532"/>' +
      '<ellipse cx="32" cy="36" rx="17" ry="18" fill="#9b6b3f"/><ellipse cx="32" cy="44" rx="10" ry="9" fill="#e9cfa8"/>' +
      '<circle cx="25" cy="30" r="6.5" fill="#fff8ea"/><circle cx="39" cy="30" r="6.5" fill="#fff8ea"/>' +
      '<circle cx="25" cy="30" r="3" fill="#2b1d14"/><circle cx="39" cy="30" r="3" fill="#2b1d14"/>' +
      '<path d="M30 35 L34 35 L32 39 Z" fill="#e8a33a"/>',
  },
  rabbit: {
    label: 'Rabbit', bg: '#e4cbcb',
    art: '<ellipse cx="24" cy="15" rx="4.5" ry="12" fill="#f4f1ec"/><ellipse cx="40" cy="15" rx="4.5" ry="12" fill="#f4f1ec"/>' +
      '<ellipse cx="24" cy="15" rx="2" ry="8" fill="#f2b6b6"/><ellipse cx="40" cy="15" rx="2" ry="8" fill="#f2b6b6"/>' +
      '<circle cx="32" cy="37" r="15" fill="#f4f1ec"/>' + eyes(35, 6, 2.3) +
      '<path d="M30.5 40 h3 l-1.5 1.8 z" fill="#e07a7a"/>' + smile(43, 2.6) + cheeks(41),
  },
  koala: {
    label: 'Koala', bg: '#d8cfe6',
    art: '<circle cx="15" cy="27" r="9" fill="#9aa1a8"/><circle cx="49" cy="27" r="9" fill="#9aa1a8"/>' +
      '<circle cx="15" cy="27" r="5" fill="#dfe2e5"/><circle cx="49" cy="27" r="5" fill="#dfe2e5"/>' +
      '<circle cx="32" cy="35" r="16" fill="#b4bac0"/>' + eyes(32, 7, 2.3) +
      '<ellipse cx="32" cy="39" rx="4" ry="5" fill="#3a3a3a"/>',
  },
  penguin: {
    label: 'Penguin', bg: '#c5d3e3',
    art: '<ellipse cx="32" cy="35" rx="18" ry="19" fill="#2f3640"/>' +
      '<path d="M20 34 Q20 22 32 26 Q44 22 44 34 Q44 50 32 50 Q20 50 20 34 Z" fill="#fafafa"/>' +
      eyes(33, 6, 2.4) + '<path d="M29 38 L35 38 L32 42 Z" fill="#f2a33a"/>' + cheeks(40),
  },
  tiger: {
    label: 'Tiger', bg: '#efe0b8',
    art: '<circle cx="19" cy="19" r="6" fill="#ee8a2b"/><circle cx="45" cy="19" r="6" fill="#ee8a2b"/>' +
      '<circle cx="32" cy="34" r="17" fill="#ee8a2b"/><ellipse cx="32" cy="41" rx="9" ry="7" fill="#fff4e4"/>' +
      '<path d="M32 17 v6 M26 19 l2 5 M38 19 l-2 5 M15 30 h6 M15 35 h5 M49 30 h-6 M49 35 h-5" stroke="#2b1d14" stroke-width="2" stroke-linecap="round"/>' +
      eyes(31) + '<path d="M30.5 37 h3 l-1.5 2 z" fill="#2b1d14"/>' + smile(41, 3),
  },
};

// ---------- Faces: a little more detailed people ----------

const SKIN = { light: '#f3d2b3', fair: '#e9bc93', tan: '#c98e63', brown: '#9a6543', deep: '#6b4229' } as const;
const HAIR = { black: '#231812', brown: '#4a2f1d', auburn: '#8a3f1f', blonde: '#d8a94e', grey: '#9a9a9a', white: '#e8e4de' } as const;

interface FaceSpec {
  label: string;
  bg: string;
  skin: string;
  hair: string;
  /** Hair or head covering, drawn behind/over the head. */
  style: 'short' | 'long' | 'bun' | 'curly' | 'buzz' | 'bob' | 'ponytail' | 'turban' | 'hijab' | 'bald' | 'spiky';
  shirt: string;
  cover?: string;
  beard?: boolean;
  moustache?: boolean;
  glasses?: 'round' | 'square' | 'sun';
  earrings?: boolean;
  freckles?: boolean;
  bindi?: boolean;
}

function face(s: FaceSpec): Drawing {
  const back: string[] = [];
  const front: string[] = [];
  const headY = 29;
  // Hair behind the head.
  if (s.style === 'long') back.push(`<path d="M17 28 C15 10 49 10 47 28 L49 52 L15 52 Z" fill="${s.hair}"/>`);
  if (s.style === 'bob') back.push(`<path d="M17 30 C15 11 49 11 47 30 L47 42 C44 44 20 44 17 42 Z" fill="${s.hair}"/>`);
  if (s.style === 'ponytail') back.push(`<path d="M44 22 C54 24 54 40 48 46 C50 38 48 30 44 28 Z" fill="${s.hair}"/>`);
  if (s.style === 'hijab') back.push(`<path d="M14 30 C14 8 50 8 50 30 L52 60 L12 60 Z" fill="${s.cover}"/>`);
  // Shoulders and neck.
  const body =
    `<path d="M10 66 C12 50 52 50 54 66 Z" fill="${s.shirt}"/>` +
    `<path d="M27 42 h10 v8 C35 52 29 52 27 50 Z" fill="${s.skin}"/>`;
  // Head and ears.
  const head =
    `<ellipse cx="18.5" cy="${headY + 1}" rx="2.6" ry="3.6" fill="${s.skin}"/><ellipse cx="45.5" cy="${headY + 1}" rx="2.6" ry="3.6" fill="${s.skin}"/>` +
    `<ellipse cx="32" cy="${headY}" rx="13.5" ry="15" fill="${s.skin}"/>`;
  if (s.earrings) front.push('<circle cx="18.5" cy="35.5" r="1.6" fill="#e6b84a"/><circle cx="45.5" cy="35.5" r="1.6" fill="#e6b84a"/>');
  // Hair or covering on top.
  switch (s.style) {
    case 'short':
      front.push(`<path d="M18.5 26 C18 11 46 11 45.5 26 C42 19 30 16 18.5 26 Z" fill="${s.hair}"/>`);
      break;
    case 'spiky':
      front.push(`<path d="M18.5 26 L19 16 L23 19 L25 12 L29 17 L32 10 L35 17 L39 12 L41 19 L45 16 L45.5 26 C40 20 24 20 18.5 26 Z" fill="${s.hair}"/>`);
      break;
    case 'buzz':
      front.push(`<path d="M19 24 C19 13 45 13 45 24 C40 19.5 24 19.5 19 24 Z" fill="${s.hair}" opacity="0.85"/>`);
      break;
    case 'long':
    case 'bob':
    case 'ponytail':
      front.push(`<path d="M18.5 27 C18 11 46 11 45.5 27 C43 18 36 16 32 20 C28 16 21 18 18.5 27 Z" fill="${s.hair}"/>`);
      break;
    case 'bun':
      front.push(`<circle cx="32" cy="11" r="6" fill="${s.hair}"/><path d="M18.5 26 C18 12 46 12 45.5 26 C41 18 23 18 18.5 26 Z" fill="${s.hair}"/>`);
      break;
    case 'curly':
      for (const [cx, cy] of [[21, 21], [25, 15.5], [31, 13], [37, 14.5], [42, 19], [19, 27], [45, 26]]) {
        front.push(`<circle cx="${cx}" cy="${cy}" r="5.2" fill="${s.hair}"/>`);
      }
      break;
    case 'turban':
      front.push(
        `<path d="M17 25 C16 9 48 9 47 25 C44 21 20 21 17 25 Z" fill="${s.cover}"/>` +
        `<path d="M20 20 C26 14 38 14 44 20" stroke="rgba(0,0,0,0.18)" stroke-width="1.6" fill="none"/>` +
        `<path d="M22 15.5 C28 11 36 11 42 15.5" stroke="rgba(0,0,0,0.14)" stroke-width="1.4" fill="none"/>`,
      );
      break;
    case 'hijab':
      front.push(`<path d="M17 30 C16 12 48 12 47 30 C46 22 40 17 32 17 C24 17 18 22 17 30 Z" fill="${s.cover}"/>`);
      break;
    case 'bald':
      front.push('<ellipse cx="27" cy="19" rx="4" ry="2" fill="#fff" opacity="0.25"/>');
      break;
  }
  // Face details.
  front.push(eyes(30, 5.8, 1.9));
  if (s.style !== 'hijab') {
    front.push(`<path d="M23.5 25.2 q3 -1.6 5.6 0 M34.9 25.2 q2.6 -1.6 5.6 0" stroke="${s.hair === HAIR.white ? HAIR.grey : s.hair}" stroke-width="1.3" fill="none" stroke-linecap="round"/>`);
  }
  front.push(`<path d="M31.2 32.5 q0.8 2 1.6 0" stroke="rgba(60,30,15,0.45)" stroke-width="1.1" fill="none" stroke-linecap="round"/>`);
  if (s.freckles) front.push('<g fill="#a5643e" opacity="0.55"><circle cx="24" cy="34" r="0.7"/><circle cx="26" cy="35.3" r="0.7"/><circle cx="25" cy="33" r="0.6"/><circle cx="40" cy="34" r="0.7"/><circle cx="38" cy="35.3" r="0.7"/><circle cx="39" cy="33" r="0.6"/></g>');
  if (s.bindi) front.push('<circle cx="32" cy="24.6" r="1.1" fill="#c0392b"/>');
  if (s.beard) {
    front.push(`<path d="M19 30 C19.5 46 44.5 46 45 30 C43 39 36 40 32 40 C28 40 21 39 19 30 Z" fill="${s.hair}"/>`);
    front.push(smile(37.5, 3.2, '#f3dccb'));
  } else {
    front.push(smile(37, 3.6));
    front.push(cheeks(35, 8.5));
  }
  if (s.moustache) front.push(`<path d="M27 35.2 C29 33.6 31 34 32 35 C33 34 35 33.6 37 35.2 C35 36.2 33 35.8 32 35.4 C31 35.8 29 36.2 27 35.2 Z" fill="${s.hair}"/>`);
  if (s.glasses === 'round') front.push('<g stroke="#2b1d14" stroke-width="1.4" fill="none"><circle cx="26.2" cy="30" r="4"/><circle cx="37.8" cy="30" r="4"/><path d="M30.2 30h3.6"/></g>');
  if (s.glasses === 'square') front.push('<g stroke="#2b1d14" stroke-width="1.5" fill="rgba(255,255,255,0.12)"><rect x="21.6" y="26.6" width="9" height="6.6" rx="1.6"/><rect x="33.4" y="26.6" width="9" height="6.6" rx="1.6"/><path d="M30.6 29.4h2.8" fill="none"/></g>');
  if (s.glasses === 'sun') front.push('<g fill="#1f2328"><rect x="21.4" y="26.4" width="9.4" height="6.4" rx="2.4"/><rect x="33.2" y="26.4" width="9.4" height="6.4" rx="2.4"/><path d="M30.8 28.4h2.4v1.2h-2.4z"/></g>');
  return { label: s.label, bg: s.bg, art: back.join('') + body + head + front.join('') };
}

export const FACES: Record<string, Drawing> = {
  'f-curls': face({ label: 'Curly hair', bg: '#e4cbcb', skin: SKIN.brown, hair: HAIR.black, style: 'curly', shirt: '#b25a3c', earrings: true }),
  'f-beard': face({ label: 'Beard and glasses', bg: '#c5d3e3', skin: SKIN.fair, hair: HAIR.brown, style: 'short', shirt: '#2f5a48', beard: true, glasses: 'square' }),
  'f-turban': face({ label: 'Turban and beard', bg: '#efe0b8', skin: SKIN.tan, hair: HAIR.black, style: 'turban', cover: '#c0503a', shirt: '#3f5370', beard: true }),
  'f-hijab': face({ label: 'Headscarf', bg: '#c9dcd3', skin: SKIN.tan, hair: HAIR.black, style: 'hijab', cover: '#5a4a7a', shirt: '#5a4a7a', earrings: false }),
  'f-bun': face({ label: 'Bun and bindi', bg: '#d8cfe6', skin: SKIN.brown, hair: HAIR.black, style: 'bun', shirt: '#b25a3c', bindi: true, earrings: true }),
  'f-long': face({ label: 'Long hair, freckles', bg: '#efe0b8', skin: SKIN.light, hair: HAIR.auburn, style: 'long', shirt: '#2f5a48', freckles: true }),
  'f-sun': face({ label: 'Sunglasses', bg: '#c9dcd3', skin: SKIN.deep, hair: HAIR.black, style: 'buzz', shirt: '#e2702f', glasses: 'sun' }),
  'f-grey': face({ label: 'Grey hair and moustache', bg: '#e4cbcb', skin: SKIN.fair, hair: HAIR.grey, style: 'short', shirt: '#6b4a2a', moustache: true, glasses: 'round' }),
  'f-bob': face({ label: 'Bob and round glasses', bg: '#c5d3e3', skin: SKIN.light, hair: HAIR.black, style: 'bob', shirt: '#7a3a3a', glasses: 'round' }),
  'f-pony': face({ label: 'Ponytail', bg: '#d8cfe6', skin: SKIN.fair, hair: HAIR.blonde, style: 'ponytail', shirt: '#3f5370', earrings: true }),
  'f-bald': face({ label: 'Bald with beard', bg: '#efe0b8', skin: SKIN.deep, hair: HAIR.black, style: 'bald', shirt: '#2f5a48', beard: true }),
  'f-spiky': face({ label: 'Spiky hair', bg: '#c9dcd3', skin: SKIN.light, hair: HAIR.brown, style: 'spiky', shirt: '#b25a3c' }),
  'f-silver': face({ label: 'White hair', bg: '#d8cfe6', skin: SKIN.brown, hair: HAIR.white, style: 'bob', shirt: '#6b4a2a', glasses: 'round', earrings: true }),
};

export function drawingSvg(d: Drawing): string {
  return `<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><rect width="64" height="64" fill="${d.bg}"/>${d.art}</svg>`;
}
