import {
  Activity, ArrowDown, ArrowLeft, ArrowUp, Brain, ChartColumn, ChevronDown, ArrowRightLeft, ArrowUpRight, BookOpen, Bot, Boxes,
  CheckCheck, ChevronRight, CircleHelp, ClipboardList, ClipboardPen, Clock3, Contact, CreditCard,
  Ellipsis, Factory, FileCheck2, FilePlus2, FileSearch, FileText,
  Files, History, Images, Inbox, Landmark, Layers,
  LayoutGrid, Lightbulb, ListChecks, Map, MapPin, Megaphone, MessageCircle, MessageCircleQuestion, MessagesSquare,
  Monitor, Network, NotebookTabs, PackageCheck, PackageOpen, Plug,
  Printer, Radar, Receipt, RefreshCcw, RefreshCw, Repeat2, Scale,
  ScanBarcode, ScanEye, ScanLine, ScanText, Scissors, Search, SearchCheck,
  Send, ShieldCheck, Shirt, ShoppingBag, ShoppingCart, Store, Sun, Tags,
  Truck, Undo2, UserRound, Users, Wallet, Warehouse, type LucideIcon,
  ArrowRight, Briefcase, Calendar, Check, ExternalLink, GitPullRequest, Hash, IndianRupee, KeyRound, Laptop, Link, Lock, Pencil, Plus,
  SlidersHorizontal, Trash2, TriangleAlert, User, X,
  CircleCheck, Eye, Flag, GripVertical, Play, Settings,
  Mail, Sparkles,
} from "lucide-react";

const icons: Record<string, LucideIcon> = {
  "arrow-left": ArrowLeft, "chevron-down": ChevronDown, "arrow-right-left": ArrowRightLeft, "arrow-up-right": ArrowUpRight,
  "book-open": BookOpen, "bot": Bot, "boxes": Boxes,
  "check-check": CheckCheck, "chevron-right": ChevronRight, "clipboard-list": ClipboardList,
  "clipboard-pen": ClipboardPen, "clock-3": Clock3, "contact": Contact,
  "ellipsis": Ellipsis, "factory": Factory, "file-check-2": FileCheck2,
  "file-plus-2": FilePlus2, "file-search": FileSearch, "file-text": FileText,
  "files": Files, "history": History, "images": Images,
  "inbox": Inbox, "landmark": Landmark, "layers": Layers,
  "layout-grid": LayoutGrid, "list-checks": ListChecks, "map-pin": MapPin,
  "megaphone": Megaphone, "message-circle": MessageCircle, "messages-square": MessagesSquare,
  "monitor": Monitor, "network": Network, "notebook-tabs": NotebookTabs,
  "package-check": PackageCheck, "package-open": PackageOpen, "plug": Plug,
  "printer": Printer, "receipt": Receipt, "refresh-ccw": RefreshCcw,
  "refresh-cw": RefreshCw, "repeat-2": Repeat2, "scale": Scale,
  "scan-barcode": ScanBarcode, "scan-eye": ScanEye, "scan-line": ScanLine,
  "scan-text": ScanText, "scissors": Scissors, "search": Search, "search-check": SearchCheck,
  "send": Send, "shirt": Shirt, "shopping-bag": ShoppingBag,
  "shopping-cart": ShoppingCart, "store": Store, "tags": Tags,
  "truck": Truck, "undo-2": Undo2, "user-round": UserRound,
  "users": Users, "wallet": Wallet, "warehouse": Warehouse,
  "activity": Activity, "brain": Brain, "chart-column": ChartColumn, "circle-help": CircleHelp,
  "lightbulb": Lightbulb, "map": Map, "message-circle-question": MessageCircleQuestion,
  "radar": Radar, "shield-check": ShieldCheck, "sun": Sun, "credit-card": CreditCard,
  // Logistics (Figma page 13, frames 80–82).
  "arrow-right": ArrowRight, "briefcase": Briefcase, "check": Check, "calendar": Calendar, "external-link": ExternalLink, "git-pull-request": GitPullRequest, "hash": Hash,
  "indian-rupee": IndianRupee, "key-round": KeyRound, "laptop": Laptop, "link": Link, "lock": Lock, "pencil": Pencil, "plus": Plus,
  "sliders-horizontal": SlidersHorizontal, "trash-2": Trash2, "triangle-alert": TriangleAlert, "user": User, "x": X,
  // Today v2 (Figma page 13, frames 92–96).
  "circle-check": CircleCheck, "eye": Eye, "flag": Flag, "grip-vertical": GripVertical, "play": Play, "settings": Settings,
  // Sales (Figma page 13, frames 116–118).
  "mail": Mail, "sparkles": Sparkles,
  // Problems (Figma page 13, frames 131–133).
  "arrow-up": ArrowUp, "arrow-down": ArrowDown,
};

export function Glyph({ name }: { name: string }) {
  const Icon = icons[name] ?? Layers;
  return <Icon size={16} strokeWidth={1.8} aria-hidden="true" />;
}
