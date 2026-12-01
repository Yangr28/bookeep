import { useMemo } from 'react';
import { ModelLevel } from '../utils/learnedModel';

interface AiMascotProps {
  level?: ModelLevel;
  size?: number;
  className?: string;
  animated?: boolean;
  blink?: boolean;
  gaze?: { x: number; y: number };
  mood?: 'auto' | 'happy' | 'sleepy' | 'thinking' | 'worried';
  limbs?: boolean;
  attentive?: boolean;
  hop?: boolean;
  celebrate?: boolean;
}

/**
 * Booky · 极简流光能量团（Siri 风格）
 * - 一个 div，一条 keyframes
 * - 动画 = 呼吸脉冲 + 背景缓慢流动
 * - 去掉所有漂移/多层/边框/星点
 */
export const AiMascot = ({
  mood = 'auto',
  level = 'learner',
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
    if (mood === 'sleepy') return 'masoct-tint-sleepy';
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
