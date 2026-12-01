import { useId } from 'react';
import { ModelLevel } from '../utils/learnedModel';

interface AiMascotProps {
  /** 学习等级：决定表情（初学睡着、熟练微笑、精通戴帽） */
  level?: ModelLevel;
  size?: number;
  className?: string;
  /** 是否显示轻微呼吸动画 */
  animated?: boolean;
  /** 宠物模式：定时眨眼 */
  blink?: boolean;
  /** 眼珠偏移（像素），让眼神跟随指针 */
  gaze?: { x: number; y: number };
  /** 表情覆盖：happy 弯眼张嘴笑，sleepy 睡觉，thinking 脑袋歪+眨眼暂停，worried 皱眉 */
  mood?: 'auto' | 'happy' | 'sleepy' | 'thinking' | 'worried';
  /** 宠物模式：画上小手小脚 */
  limbs?: boolean;
  /** 输入框聚焦时传入：形象从放松变"认真听讲" */
  attentive?: boolean;
  /** 刚被点击卖萌时传 true：触发一次 hop + wink 眨眼 */
  hop?: boolean;
}

/**
 * Bookeep 专属 AI 形象「Booky」：一本会记账的小书。
 * 纯矢量 SVG，跟随主题色，不引入任何图片资源。
 *
 * 状态组合：
 * - blink + animated + limbs + attentive + mood: thinking → 思考中
 * - blink + animated + limbs + attentive + mood: happy   → 开心听讲
 * - blink + animated + limbs + attentive: false          → 待机放空
 * - blink + animated + limbs + mood: sleepy              → 打瞌睡
 * - blink + animated + limbs + mood: worried             → 担心（低置信度）
 * - hop=true                                             → 蹦一下卖萌
 */
export const AiMascot = ({
  level = 'learner',
  size = 48,
  className = '',
  animated = true,
  blink = false,
  gaze,
  mood = 'auto',
  limbs = false,
  attentive = false,
  hop = false,
}: AiMascotProps) => {
  const uid = useId().replace(/:/g, '');
  const asleep = mood === 'sleepy' || (mood === 'auto' && level === 'starter');
  const happy = mood === 'happy';
  const thinking = mood === 'thinking';
  const worried = mood === 'worried';
  const expert = level === 'expert';
  const gx = gaze?.x ?? 0;
  const gy = gaze?.y ?? 0;

  // 空闲时（未聚焦）随机做个小动作：身体左右轻摆 + 小手微挥
  // 用 className 而非内联，便于 CSS 调度 keyframes
  const idleClass = animated && !attentive && !asleep && !thinking && !happy ? 'mascot-idle-sway' : '';

  // 手脚分别独立动画：手臂轻摆、小脚踮脚
  const armAnim = animated && limbs && attentive ? 'mascot-arm-wave' : '';
  const footAnim = animated && limbs ? 'mascot-foot-tap' : '';

  // 整个形象的"被戳一下"卖萌跳跃
  const hopClass = hop ? 'mascot-hop' : '';

  // 眼睛组：正常眨眼 / 思考时暂停 + 脑袋微歪 / 被戳时 wink
  const eyeAnimClass =
    hop && !happy
      ? 'mascot-eye-wink'
      : thinking
        ? 'mascot-eye-think'
        : blink
          ? 'mascot-eyes-blink'
          : '';

  // 思考时书本整体微歪
  const tiltClass = thinking ? 'mascot-tilt' : '';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={`${animated ? 'mascot-float' : ''} ${idleClass} ${tiltClass} ${hopClass} ${className}`}
      aria-hidden="true"
    >
      <defs>
        {/* 顶部高光 / 底部阴影：给书本一点立体感 */}
        <linearGradient id={`${uid}-gloss`} x1="32" y1="11" x2="32" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.22" />
          <stop offset="45%" stopColor="#ffffff" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${uid}-shade`} x1="32" y1="30" x2="32" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#000000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.2" />
        </linearGradient>
        <clipPath id={`${uid}-clip`}>
          <rect x="10.5" y="11" width="43" height="45" rx="15" />
        </clipPath>
      </defs>

      {/* 书签天线 + 金色光点（加呼吸动画让它更有生命力） */}
      <path d="M32 11V6.5" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
      <circle
        cx="32" cy="5" r="4.2" fill="#E7B34A" opacity="0.22"
        className={animated ? 'mascot-antenna-pulse' : ''}
      />
      <circle cx="32" cy="5" r="2.9" fill="#E7B34A" />
      <circle cx="33" cy="4.1" r="0.85" fill="#ffffff" opacity="0.95" />

      {/* 小手小脚（宠物模式）：先画，身体会遮住根部 */}
      {limbs && (
        <>
          {/* 小脚 + 踮脚动画 */}
          <g className={footAnim}>
            <rect x="18.5" y="53.5" width="9" height="6" rx="3" fill="var(--primary-ink)" opacity="0.88" />
            <rect x="36.5" y="53.5" width="9" height="6" rx="3" fill="var(--primary-ink)" opacity="0.88" />
            {/* 肉垫点缀 */}
            <circle cx="23" cy="56.3" r="0.9" fill="var(--primary)" opacity="0.35" />
            <circle cx="41" cy="56.3" r="0.9" fill="var(--primary)" opacity="0.35" />
          </g>
          {/* 左臂 + 小手：待机时微挥 */}
          <g className={armAnim} style={{ transformOrigin: '12.5px 36.5px' }}>
            <path d="M12.5 36.5c-3.4 1.4-5.8 4.2-6.3 7" stroke="var(--primary)" strokeWidth="3.6" strokeLinecap="round" />
            <circle cx="5.9" cy="44.6" r="3.1" fill="var(--primary)" />
            <circle cx="5.9" cy="44.6" r="1.1" fill="var(--primary-ink)" opacity="0.25" />
          </g>
          {/* 右臂 + 小手：反向挥 */}
          <g className={armAnim} style={{ transformOrigin: '51.5px 36.5px', animationDelay: '-0.4s' }}>
            <path d="M51.5 36.5c3.4 1.4 5.8 4.2 6.3 7" stroke="var(--primary)" strokeWidth="3.6" strokeLinecap="round" />
            <circle cx="58.1" cy="44.6" r="3.1" fill="var(--primary)" />
            <circle cx="58.1" cy="44.6" r="1.1" fill="var(--primary-ink)" opacity="0.25" />
          </g>
        </>
      )}

      {/* 书本身体 */}
      <rect x="10.5" y="11" width="43" height="45" rx="15" fill="var(--primary)" />
      {/* 立体光影 + 书脊 */}
      <g clipPath={`url(#${uid}-clip)`}>
        <rect x="10.5" y="11" width="43" height="45" fill={`url(#${uid}-gloss)`} />
        <rect x="10.5" y="30" width="43" height="26" fill={`url(#${uid}-shade)`} />
        {/* 书脊色带 */}
        <rect x="10.5" y="11" width="6.5" height="45" fill="var(--primary-ink)" opacity="0.18" />
        {/* 装订缝线（比原来的短线更密，看起来像胶装书脊） */}
        <g opacity="0.45" stroke="var(--primary-ink)" strokeWidth="0.9" strokeLinecap="round">
          <line x1="13.7" y1="15" x2="15.3" y2="15" />
          <line x1="13.7" y1="22" x2="15.3" y2="22" />
          <line x1="13.7" y1="29" x2="15.3" y2="29" />
          <line x1="13.7" y1="36" x2="15.3" y2="36" />
          <line x1="13.7" y1="43" x2="15.3" y2="43" />
          <line x1="13.7" y1="50" x2="15.3" y2="50" />
        </g>
        {/* 书口（右侧）：浅浅的层次感 */}
        <rect x="52.3" y="12.5" width="1.2" height="42" rx="0.6" fill="#ffffff" opacity="0.14" />
      </g>

      {/* 金色书签丝带（加微飘动动画） */}
      <path
        className={animated ? 'mascot-ribbon-wave' : ''}
        d="M46.8 48h5.2v11l-2.6-2-2.6 2z"
        fill="#E7B34A" opacity="0.92"
        style={{ transformOrigin: '49.4px 48px' }}
      />

      {/* 书页（脸） */}
      <rect x="17.5" y="19" width="29" height="30" rx="10.5" fill="var(--card)" />

      {/* 表情 */}
      {asleep ? (
        <>
          <path d="M23.5 32.5c1.4 1.6 3.6 1.6 5 0" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M35.5 32.5c1.4 1.6 3.6 1.6 5 0" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M29 39c1.6 1.2 4 1.2 5.6 0" stroke="var(--primary-ink)" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
          <text x="49" y="18" fontSize="7" fill="var(--primary-ink)" opacity="0.65">z</text>
          <text x="54" y="12" fontSize="5" fill="var(--primary-ink)" opacity="0.4">z</text>
        </>
      ) : thinking ? (
        <>
          {/* 思考：一只眼睁、一只眼半眯，嘴抿着 */}
          <g className={eyeAnimClass}>
            <circle cx={26.2 + gx} cy={31.8 + gy} r="2.6" fill="var(--primary-ink)" />
            <circle cx={27.0 + gx} cy={30.6 + gy} r="0.9" fill="#ffffff" />
            <path d={`M${34.4 + gx} ${31.8 + gy}c1.2 -1.4 3.2 -1.4 4.4 0`} stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          </g>
          {/* 抿嘴 */}
          <path d="M28.5 39.5h7" stroke="var(--primary-ink)" strokeWidth="1.8" strokeLinecap="round" />
          {/* 小问号 */}
          <g opacity="0.75">
            <circle cx="50" cy="22" r="4.5" fill="var(--primary-soft)" />
            <text x="50" y="26.5" fontSize="8" fill="var(--primary-ink)" fontWeight="700" textAnchor="middle">?</text>
          </g>
        </>
      ) : worried ? (
        <>
          {/* 担心：眉毛下垂 + 眼睛扁 + 小嘴微张 */}
          <path d="M22 27c2.2 -1.2 4.8 -1.2 6.4 0" stroke="var(--primary-ink)" strokeWidth="1.6" strokeLinecap="round" />
          <path d="M35.6 27c2.2 -1.2 4.8 -1.2 6.4 0" stroke="var(--primary-ink)" strokeWidth="1.6" strokeLinecap="round" />
          <g className={eyeAnimClass}>
            <ellipse cx={26.2 + gx} cy={32 + gy} rx="2.4" ry="1.8" fill="var(--primary-ink)" />
            <ellipse cx={37.8 + gx} cy={32 + gy} rx="2.4" ry="1.8" fill="var(--primary-ink)" />
          </g>
          <ellipse cx="32" cy="39.2" rx="1.8" ry="1.2" fill="var(--primary-ink)" opacity="0.75" />
        </>
      ) : happy ? (
        <>
          {/* 开心：弯弯眼 + 张嘴笑 */}
          <path d="M23 32.5c1.5-1.8 3.9-1.8 5.4 0" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M35.6 32.5c1.5-1.8 3.9-1.8 5.4 0" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M27.5 38.5c1.6 3.6 7.4 3.6 9 0z" fill="var(--primary-ink)" opacity="0.85" />
          <ellipse cx="21.5" cy="38" rx="2.8" ry="1.8" fill="var(--primary)" opacity="0.3" />
          <ellipse cx="42.5" cy="38" rx="2.8" ry="1.8" fill="var(--primary)" opacity="0.3" />
        </>
      ) : (
        <>
          {/* 普通状态：眼珠带注视偏移，眨眼组整体压扁 */}
          <g className={eyeAnimClass}>
            <circle cx={26.2 + gx} cy={31.8 + gy} r="2.8" fill="var(--primary-ink)" />
            <circle cx={37.8 + gx} cy={31.8 + gy} r="2.8" fill="var(--primary-ink)" />
            <circle cx={27.1 + gx} cy={30.7 + gy} r="1" fill="#ffffff" />
            <circle cx={38.7 + gx} cy={30.7 + gy} r="1" fill="#ffffff" />
            <circle cx={25.6 + gx} cy={32.9 + gy} r="0.45" fill="#ffffff" opacity="0.7" />
            <circle cx={37.2 + gx} cy={32.9 + gy} r="0.45" fill="#ffffff" opacity="0.7" />
          </g>
          <path
            d={expert ? 'M27 39c2.4 3 7.6 3 10 0' : 'M28 39.5c1.8 2 6.2 2 8 0'}
            stroke="var(--primary-ink)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* 腮红 */}
          <ellipse cx="21.5" cy="38" rx="2.6" ry="1.7" fill="var(--primary)" opacity="0.26" />
          <ellipse cx="42.5" cy="38" rx="2.6" ry="1.7" fill="var(--primary)" opacity="0.26" />
        </>
      )}

      {/* 熟练及以上：头顶小皇冠 */}
      {expert && (
        <path
          d="M22 12.5l2.6-4 3.4 2.6L32 7l4 4.1 3.4-2.6 2.6 4"
          stroke="#E7B34A"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      )}
    </svg>
  );
};
