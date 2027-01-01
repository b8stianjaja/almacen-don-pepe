import type { SVGProps } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Barcode,
  Banknote,
  BookUser,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  Info,
  LayoutGrid,
  List,
  Lock,
  MoreHorizontal,
  Package,
  Pause,
  Pencil,
  Plus,
  ReceiptText,
  Repeat,
  Scale,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
  TrendingUp,
  UserRoundCog,
  Volume2,
  VolumeX,
  Wheat,
  X,
} from 'lucide-react';

interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
}

function lucideProps(size: number, props: SVGProps<SVGSVGElement>) {
  return {
    size,
    strokeWidth: 1.9,
    'aria-hidden': true as const,
    ...props,
  };
}

/**
 * Warm Pine & Antique Gold Storefront Emblem (matches Don Pepe's medallion logo).
 */
export function BrandMarkIcon({ size = 40, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      <defs>
        <linearGradient id="adpTileBg" x1="8" y1="4" x2="56" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1F4A3E" />
          <stop offset="55%" stopColor="#16332B" />
          <stop offset="100%" stopColor="#0E221D" />
        </linearGradient>
        <linearGradient id="adpGoldTrim" x1="12" y1="10" x2="52" y2="54" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F1CE83" />
          <stop offset="55%" stopColor="#C48A29" />
          <stop offset="100%" stopColor="#9A6818" />
        </linearGradient>
        <linearGradient id="adpWindowGlow" x1="34" y1="35" x2="44" y2="45" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FCE7AC" />
          <stop offset="100%" stopColor="#D99B35" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="18" fill="url(#adpTileBg)" />
      <rect
        x="3.5"
        y="3.5"
        width="57"
        height="57"
        rx="14.5"
        stroke="url(#adpGoldTrim)"
        strokeOpacity="0.82"
        strokeWidth="1.8"
      />
      <path d="M12.5 23.5L16.5 13.5H47.5L51.5 23.5H12.5Z" fill="#FAF4E6" />
      <path d="M16.5 13.5L14.5 23.5H25L26 13.5H16.5Z" fill="#E4C382" />
      <path d="M38 13.5L39 23.5H49.5L47.5 13.5H38Z" fill="#E4C382" />
      <path
        d="M12.5 23.5C12.5 27 15.3 29.8 18.75 29.8C22.2 29.8 25 27 25 23.5H12.5Z"
        fill="#D4A653"
      />
      <path
        d="M25 23.5C25 27 27.8 29.8 31.25 29.8C34.7 29.8 37.5 27 37.5 23.5H25Z"
        fill="#FAF4E6"
      />
      <path
        d="M37.5 23.5C37.5 27 40.3 29.8 43.75 29.8C47.2 29.8 50 27 50 23.5H37.5Z"
        fill="#D4A653"
      />
      <path
        d="M17 31H47V48C47 49.6569 45.6569 51 44 51H20C18.3431 51 17 49.6569 17 48V31Z"
        fill="#FAF4E6"
      />
      <rect x="21.5" y="36.5" width="9.5" height="14.5" rx="2" fill="#16332B" />
      <rect x="34" y="35.5" width="9.5" height="9" rx="2" fill="url(#adpWindowGlow)" />
      <path d="M34 40H43.5M38.75 35.5V44.5" stroke="#FFFDF8" strokeOpacity="0.65" strokeWidth="1" />
      <circle cx="28.5" cy="44" r="1.3" fill="#F1CE83" />
      <path d="M14 52.5H50" stroke="url(#adpGoldTrim)" strokeOpacity="0.7" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function ScaleIcon({ size = 18, ...props }: IconProps) {
  return <Scale {...lucideProps(size, props)} />;
}

export function TagIcon({ size = 18, ...props }: IconProps) {
  return <Tag {...lucideProps(size, props)} />;
}

export function BookUserIcon({ size = 18, ...props }: IconProps) {
  return <BookUser {...lucideProps(size, props)} />;
}

export function BoxIcon({ size = 18, ...props }: IconProps) {
  return <Package {...lucideProps(size, props)} />;
}

export function ChartBarIcon({ size = 18, ...props }: IconProps) {
  return <TrendingUp {...lucideProps(size, props)} />;
}

export function SearchIcon({ size = 18, ...props }: IconProps) {
  return <Search {...lucideProps(size, props)} />;
}

export function BarcodeIcon({ size = 18, ...props }: IconProps) {
  return <Barcode {...lucideProps(size, props)} />;
}

export function CashIcon({ size = 18, ...props }: IconProps) {
  return <Banknote {...lucideProps(size, props)} />;
}

export function LockIcon({ size = 16, ...props }: IconProps) {
  return <Lock {...lucideProps(size, props)} />;
}

export function UserSwitchIcon({ size = 16, ...props }: IconProps) {
  return <UserRoundCog {...lucideProps(size, props)} />;
}

export function CheckCircleIcon({ size = 18, ...props }: IconProps) {
  return <CheckCircle2 {...lucideProps(size, props)} />;
}

export function AlertTriangleIcon({ size = 18, ...props }: IconProps) {
  return <AlertTriangle {...lucideProps(size, props)} />;
}

export function InfoCircleIcon({ size = 18, ...props }: IconProps) {
  return <Info {...lucideProps(size, props)} />;
}

export function CloseIcon({ size = 16, ...props }: IconProps) {
  return <X {...lucideProps(size, props)} />;
}

export function PlusIcon({ size = 16, ...props }: IconProps) {
  return <Plus {...lucideProps(size, props)} />;
}

export function ShieldCheckIcon({ size = 18, ...props }: IconProps) {
  return <ShieldCheck {...lucideProps(size, props)} />;
}

export function DownloadIcon({ size = 16, ...props }: IconProps) {
  return <Download {...lucideProps(size, props)} />;
}

export function ReceiptIcon({ size = 18, ...props }: IconProps) {
  return <ReceiptText {...lucideProps(size, props)} />;
}

export function CameraIcon({ size = 18, ...props }: IconProps) {
  return <Camera {...lucideProps(size, props)} />;
}

export function StarIcon({
  size = 16,
  filled = false,
  ...props
}: IconProps & { filled?: boolean }) {
  return (
    <Star
      {...lucideProps(size, props)}
      fill={filled ? 'currentColor' : 'none'}
    />
  );
}

export function CopyIcon({ size = 16, ...props }: IconProps) {
  return <Copy {...lucideProps(size, props)} />;
}

export function GridIcon({ size = 16, ...props }: IconProps) {
  return <LayoutGrid {...lucideProps(size, props)} />;
}

export function ListIcon({ size = 16, ...props }: IconProps) {
  return <List {...lucideProps(size, props)} />;
}

export function ArrowRightIcon({ size = 16, ...props }: IconProps) {
  return <ArrowRight {...lucideProps(size, props)} />;
}

export function TrashIcon({ size = 15, ...props }: IconProps) {
  return <Trash2 {...lucideProps(size, props)} />;
}

export function MoreHorizontalIcon({ size = 16, ...props }: IconProps) {
  return <MoreHorizontal {...lucideProps(size, props)} />;
}

export function SparklesIcon({ size = 16, ...props }: IconProps) {
  return <Sparkles {...lucideProps(size, props)} />;
}

export function SlidersIcon({ size = 16, ...props }: IconProps) {
  return <SlidersHorizontal {...lucideProps(size, props)} />;
}

export function PauseIcon({ size = 15, ...props }: IconProps) {
  return <Pause {...lucideProps(size, props)} />;
}

export function ChevronDownIcon({ size = 15, ...props }: IconProps) {
  return <ChevronDown {...lucideProps(size, props)} />;
}

export function WheatIcon({ size = 16, ...props }: IconProps) {
  return <Wheat {...lucideProps(size, props)} />;
}

export function PencilIcon({ size = 15, ...props }: IconProps) {
  return <Pencil {...lucideProps(size, props)} />;
}

export function CalendarIcon({ size = 18, ...props }: IconProps) {
  return <CalendarDays {...lucideProps(size, props)} />;
}

export function ChevronLeftIcon({ size = 18, ...props }: IconProps) {
  return <ChevronLeft {...lucideProps(size, props)} />;
}

export function ChevronRightIcon({ size = 18, ...props }: IconProps) {
  return <ChevronRight {...lucideProps(size, props)} />;
}

export function ClockIcon({ size = 15, ...props }: IconProps) {
  return <Clock {...lucideProps(size, props)} />;
}

export function RepeatIcon({ size = 14, ...props }: IconProps) {
  return <Repeat {...lucideProps(size, props)} />;
}

export function StickyNoteIcon({ size = 15, ...props }: IconProps) {
  return <StickyNote {...lucideProps(size, props)} />;
}

export function VolumeOnIcon({ size = 16, ...props }: IconProps) {
  return <Volume2 {...lucideProps(size, props)} />;
}

export function VolumeOffIcon({ size = 16, ...props }: IconProps) {
  return <VolumeX {...lucideProps(size, props)} />;
}
