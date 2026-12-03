import { useMemo } from 'react';
import { ModelLevel } from '../utils/learnedModel';

interface AiMascotProps {
  level?: ModelLevel;
  size?: number;
  className?: string;
  /** 是否播放持续呼吸动画 */
  animated?: boolean;
  mood?: 'auto' | 'happy' | 'sleepy' | 'thinking' | 'worried';
  /** 输入框聚焦时变亮加速 */
  attentive?: boolean;
  /** 被戳一下的脉冲（一次性） */
  hop?: boolean;
  /** 保存成功的庆祝脉冲（一次性） */
  celebrate?: boolean;
}

/**
 * Booky · 极简流光能量团（Siri 风格）
 * - 一个 div，双层 radial-gradient 反方向漂移
 * - 持续呼吸 5.2s + 外层光晕 6.8s（不同步才有错位感）
 * - 一次性 hop/celebrate 动画 class 移除瞬间丝滑接棒持续呼吸
 */
export const AiMascot = ({
  mood = 'auto',
  size = 48,
  className = '',
  animated = true,
  attentive = false,
  hop = false,
  celebrate = false,
}: AiMascotProps) => {
  const tintClass = useMemo(() => {
    if (celebrate || mood === 'happy') return 'masoct-tint-happy';
    if (mood === 'worried') return 'masoct-tint-worried';
    if (mood === 'thinking') return 'masoct-tint-thinking';
    return 'masoct-tint-neutral';
  }, [mood, celebrate]);

  const animClass = animated ? 'masoct-anim-on' : 'masoct-anim-off';
  const focusClass = attentive ? 'masoct-focus' : '';
  const hopClass = hop ? 'mascot-hop' : '';
  const celebrateClass = celebrate ? 'mascot-celebrate' : '';

  return (
    <div
      className={`masoct-core ${tintClass} ${animClass} ${focusClass} ${hopClass} ${celebrateClass} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
};
