import {
  ArrowLeftRight,
  Banknote,
  Book,
  Briefcase,
  Car,
  CircleHelp,
  CirclePlus,
  Coffee,
  Ellipsis,
  Gift,
  GraduationCap,
  Heart,
  House,
  Landmark,
  Music,
  Percent,
  Plane,
  Receipt,
  Repeat,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Ticket,
  Utensils,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/** Icons offered in the category editor, keyed by the lucide name stored in the database. */
export const CATEGORY_ICONS = {
  'shopping-cart': ShoppingCart,
  house: House,
  zap: Zap,
  utensils: Utensils,
  car: Car,
  plane: Plane,
  repeat: Repeat,
  heart: Heart,
  shield: Shield,
  ticket: Ticket,
  'shopping-bag': ShoppingBag,
  banknote: Banknote,
  smartphone: Smartphone,
  receipt: Receipt,
  landmark: Landmark,
  briefcase: Briefcase,
  percent: Percent,
  'circle-plus': CirclePlus,
  coffee: Coffee,
  book: Book,
  gift: Gift,
  'graduation-cap': GraduationCap,
  music: Music,
  ellipsis: Ellipsis,
  'circle-help': CircleHelp,
} satisfies Record<string, LucideIcon>;
export type IconKey = keyof typeof CATEGORY_ICONS;
const ICON_BY_NAME: Record<string, LucideIcon | undefined> = CATEGORY_ICONS;

/** Older names from the first seed. */
const ALIASES: Record<string, string> = {
  home: 'house',
  'plug-zap': 'zap',
  'heart-pulse': 'heart',
  'gamepad-2': 'ticket',
  'piggy-bank': 'percent',
  'plus-circle': 'circle-plus',
};

export const UNCATEGORIZED_COLOR = '#8E98AF';
export const SWATCHES = ['#F5A524', '#FB923C', '#FB7185', '#F472B6', '#E879F9', '#C084FC', '#9B87F5', '#60A5FA', '#38BDF8', '#22B8CF', '#2DD4BF', '#34D399', '#A3E635', '#FACC15', '#A8A29E', '#94A3B8'];

export function iconFor(name: string | null | undefined): LucideIcon {
  if (!name) return CircleHelp;
  return ICON_BY_NAME[name] ?? ICON_BY_NAME[ALIASES[name] ?? ''] ?? CircleHelp;
}

/** Background tint: the colour at ~18% alpha. */
export const tint = (color: string) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}2E` : `color-mix(in srgb, ${color} 18%, transparent)`);

export interface CatLike {
  color: string | null;
  icon: string | null;
}

export function CatIcon({ cat, size = 'md', transfer }: { cat: CatLike | null; size?: 'md' | 'sm'; transfer?: boolean }) {
  const color = transfer ? UNCATEGORIZED_COLOR : (cat?.color ?? UNCATEGORIZED_COLOR);
  const Icon = transfer ? ArrowLeftRight : cat ? iconFor(cat.icon) : CircleHelp;
  return (
    <span className={`cat-ic ${size === 'sm' ? 'sm' : ''}`} style={{ background: tint(color), color }} aria-hidden="true">
      <Icon size={size === 'sm' ? 14 : 18} strokeWidth={1.9} />
    </span>
  );
}

/** Small dot used inside category chips. */
export function CatDot({ cat }: { cat: CatLike }) {
  const color = cat.color ?? UNCATEGORIZED_COLOR;
  const Icon = iconFor(cat.icon);
  return (
    <span className="dot" style={{ background: tint(color), color }} aria-hidden="true">
      <Icon size={13} strokeWidth={2} />
    </span>
  );
}

/** Account colours for the net-worth split: an accent-blue ramp, assigned in order. */
const ACCOUNT_RAMP = ['#7B93FF', '#B9C6FF', '#4C63D2', '#8E98AF', '#A3B4FF', '#3D4FA8', '#C9D0E0', '#6E7FD6'];
export const accountColor = (i: number) => ACCOUNT_RAMP[i % ACCOUNT_RAMP.length]!;
