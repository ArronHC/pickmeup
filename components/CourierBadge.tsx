import React, { memo } from 'react';
import { getCourierDefinition } from '../services/courierIcons';

interface CourierBadgeProps {
  courier?: string;
  size?: 'sm' | 'md';
}

const CourierBadge: React.FC<CourierBadgeProps> = ({ courier, size = 'md' }) => {
  const meta = getCourierDefinition(courier);
  const boxSize = size === 'sm' ? 'w-7 h-7 rounded-lg' : 'w-9 h-9 rounded-xl';
  const iconSize = size === 'sm' ? 'w-5 h-5' : 'w-6 h-6';
  const textSize = size === 'sm' ? 'text-xs' : 'text-sm';

  return (
    <div
      className={`${boxSize} flex items-center justify-center overflow-hidden flex-shrink-0 shadow-sm ring-1 ring-black/5 dark:ring-white/10 ${
        meta.icon ? 'bg-white dark:bg-slate-800' : meta.badgeClass
      }`}
      aria-hidden="true"
    >
      {meta.icon ? (
        <img
          src={meta.icon}
          alt={meta.label}
          className={`${iconSize} object-contain`}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <span className={`${textSize} font-bold leading-none select-none`}>
          {meta.shortLabel}
        </span>
      )}
    </div>
  );
};

export default memo(CourierBadge);
