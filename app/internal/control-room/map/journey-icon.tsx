import {
  Activity, ArrowLeft, Brain, ChartColumn, ChevronDown, ArrowRightLeft, ArrowUpRight, BookOpen, Bot, Boxes,
  CheckCheck, ChevronRight, CircleHelp, ClipboardList, ClipboardPen, Clock3, Contact, CreditCard,
  Ellipsis, Factory, FileCheck2, FilePlus2, FileSearch, FileText,
  Files, History, Images, Inbox, Landmark, Layers,
  LayoutGrid, Lightbulb, ListChecks, Map, MapPin, Megaphone, MessageCircle, MessageCircleQuestion, MessagesSquare,
  Monitor, Network, NotebookTabs, PackageCheck, PackageOpen, Plug,
  Printer, Radar, Receipt, RefreshCcw, RefreshCw, Repeat2, Scale,
  ScanBarcode, ScanEye, ScanLine, ScanText, Scissors, SearchCheck,
  Send, ShieldCheck, Shirt, ShoppingBag, ShoppingCart, Store, Sun, Tags,
  Truck, Undo2, UserRound, Users, Wallet, Warehouse, type LucideIcon,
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
  "scan-text": ScanText, "scissors": Scissors, "search-check": SearchCheck,
  "send": Send, "shirt": Shirt, "shopping-bag": ShoppingBag,
  "shopping-cart": ShoppingCart, "store": Store, "tags": Tags,
  "truck": Truck, "undo-2": Undo2, "user-round": UserRound,
  "users": Users, "wallet": Wallet, "warehouse": Warehouse,
  "activity": Activity, "brain": Brain, "chart-column": ChartColumn, "circle-help": CircleHelp,
  "lightbulb": Lightbulb, "map": Map, "message-circle-question": MessageCircleQuestion,
  "radar": Radar, "shield-check": ShieldCheck, "sun": Sun, "credit-card": CreditCard,
};

export function Glyph({ name }: { name: string }) {
  const Icon = icons[name] ?? Layers;
  return <Icon size={16} strokeWidth={1.8} aria-hidden="true" />;
}
