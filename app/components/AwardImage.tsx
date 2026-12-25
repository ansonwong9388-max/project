'use client';

import { useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faAward } from '@fortawesome/free-solid-svg-icons';

/** 文件名规则：award 名字转小写，非字母数字变成 "-"。例：President's Award → public/badges/president-s-award.png */
export const badgeSlug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** 奖项图片：public/badges/{slug}.png；没有这个文件就显示默认奖章图标 */
export default function AwardImage({ name, size = 'md' }: { name: string; size?: 'md' | 'lg' }) {
  const [missing, setMissing] = useState(false);
  const box = size === 'lg' ? 'h-16 w-16 text-2xl' : 'h-12 w-12 text-lg';
  if (missing) return <div className={`${box} shrink-0 rounded-full bg-amber-500/15 text-amber-300 grid place-items-center`}><FontAwesomeIcon icon={faAward} /></div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/badges/${badgeSlug(name)}.png`} alt="" className={`${box} shrink-0 object-contain`} onError={() => setMissing(true)} />;
}
