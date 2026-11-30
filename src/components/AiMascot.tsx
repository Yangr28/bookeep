import { ModelLevel } from '../utils/learnedModel';

interface AiMascotProps {
  /** 学习等级：决定表情（初学睡着、熟练微笑、精通戴帽） */
  level?: ModelLevel;
  size?: number;
  className?: string;
  /** 是否显示轻微呼吸动画 */
  animated?: boolean;
}

/**
 * Bookeep 专属 AI 形象「Booky」：一本会记账的小书。
 * 纯矢量 SVG，跟随主题色，不引入任何图片资源。
 */
export const AiMascot = ({ level = 'learner', size = 48, className = '', animated = true }: AiMascotProps) => {
  const asleep = level === 'starter';
  const expert = level === 'expert';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={`${animated ? 'mascot-float' : ''} ${className}`}
      aria-hidden="true"
    >
      {/* 书签天线 */}
      <path d="M32 12V6" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="32" cy="5" r="3" fill="var(--gold, #E7B34A)" />

      {/* 书本身体 */}
      <rect x="11" y="11" width="42" height="45" rx="15" fill="var(--primary)" />
      {/* 书页（脸） */}
      <rect x="17" y="19" width="30" height="31" rx="11" fill="var(--primary-soft)" />
      {/* 书脊 */}
      <path d="M32 12V56" stroke="var(--primary)" strokeWidth="1.5" opacity="0.22" />

      {/* 表情 */}
      {asleep ? (
        <>
          <path d="M23.5 32.5c1.4 1.6 3.6 1.6 5 0" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M35.5 32.5c1.4 1.6 3.6 1.6 5 0" stroke="var(--primary-ink)" strokeWidth="2" strokeLinecap="round" />
          <path d="M29 39c1.6 1.2 4 1.2 5.6 0" stroke="var(--primary-ink)" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
          <text x="49" y="18" fontSize="7" fill="var(--primary-ink)" opacity="0.7">z</text>
          <text x="54" y="12" fontSize="5" fill="var(--primary-ink)" opacity="0.45">z</text>
        </>
      ) : (
        <>
          <circle cx="26" cy="32" r="2.6" fill="var(--primary-ink)" />
          <circle cx="38" cy="32" r="2.6" fill="var(--primary-ink)" />
          <circle cx="26.9" cy="31" r="0.9" fill="#fff" />
          <circle cx="38.9" cy="31" r="0.9" fill="#fff" />
          <path
            d={expert ? 'M27 39c2.4 3 7.6 3 10 0' : 'M28 39.5c1.8 2 6.2 2 8 0'}
            stroke="var(--primary-ink)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* 腮红 */}
          <ellipse cx="21.5" cy="38" rx="2.6" ry="1.7" fill="var(--primary)" opacity="0.28" />
          <ellipse cx="42.5" cy="38" rx="2.6" ry="1.7" fill="var(--primary)" opacity="0.28" />
        </>
      )}

      {/* 熟练及以上：头顶小皇冠 */}
      {expert && (
        <path
          d="M22 12.5l2.6-4 3.4 2.6L32 7l4 4.1 3.4-2.6 2.6 4"
          stroke="var(--gold, #E7B34A)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      )}
    </svg>
  );
};
