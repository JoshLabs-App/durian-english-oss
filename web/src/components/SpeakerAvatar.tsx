const PHOTOS = new Set([
  'wei',
  'lian',
  'mike',
  'emily',
  'brown',
  'jess',
  'officer',
  'clerk',
  'banker',
  'worker',
  'driver',
  'professor',
  'student',
  'coworker',
  'woman-traveler',
  'woman-sample',
]);

const WOMAN_BY_LESSON: Record<string, string> = {
  'US-A2-001': 'woman-traveler',
  'US-A2-004': 'woman-sample',
  'US-A2-009': 'woman-traveler',
};

const ALIAS: Record<string, string> = {
  agent: 'clerk',
  cashier: 'clerk',
  attendant: 'worker',
};

const ROLE_ZH: Record<string, string> = {
  officer: '官员',
  clerk: '店员',
  banker: '银行职员',
  worker: '工作人员',
  driver: '司机',
  professor: '教授',
  student: '学生',
  coworker: '同事',
  woman: '女士',
  man: '男士',
  manager: '经理',
  agent: '客服',
  doctor: '医生',
  cashier: '收银员',
  attendant: '服务员',
  nurse: '护士',
  landlord: '房东',
  waiter: '服务员',
  receptionist: '前台',
};

function tintIndex(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 1000;
  return h % 5;
}

export function SpeakerAvatar({ speaker, lessonId }: { speaker: string; lessonId: string }) {
  const label = speaker.replace(/^Mr\.?\s*/, '');
  const key = label.toLowerCase();
  let photoKey = key;
  if (photoKey === 'woman') photoKey = WOMAN_BY_LESSON[lessonId] ?? 'woman-traveler';
  photoKey = ALIAS[photoKey] ?? photoKey;
  const hasPhoto = PHOTOS.has(photoKey);
  const name = ROLE_ZH[key] ?? label;

  return (
    <div className="avatar-col" aria-label={name}>
      {hasPhoto ? (
        <img className="avatar-img" src={`/assets/avatars/${photoKey}.png`} alt={name} loading="lazy" />
      ) : (
        <div className={`avatar-fallback tint-${tintIndex(key)}`}>{label.charAt(0).toUpperCase()}</div>
      )}
      <span className="avatar-name">{name}</span>
    </div>
  );
}
