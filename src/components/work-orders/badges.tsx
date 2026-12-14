import { ru } from "@/i18n/ru";
import { cn } from "@/lib/utils";
import type { WorkOrderPriorityValue, WorkOrderStatusValue } from "@/modules/work-orders";

const STATUS_STYLE: Record<WorkOrderStatusValue, string> = {
  new: "bg-blue-500/10 text-blue-700 dark:text-blue-300",
  assigned: "bg-violet-500/10 text-violet-700 dark:text-violet-300",
  in_progress: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  completed: "bg-green-500/10 text-green-700 dark:text-green-300",
  cancelled: "bg-muted text-muted-foreground",
};

const PRIORITY_STYLE: Record<WorkOrderPriorityValue, string> = {
  low: "bg-muted text-muted-foreground",
  normal: "bg-muted text-foreground",
  high: "bg-orange-500/15 text-orange-800 dark:text-orange-300",
  emergency: "bg-red-500/15 text-red-700 dark:text-red-300",
};

const badge = "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";

export function StatusBadge({ status }: { status: WorkOrderStatusValue }) {
  return <span className={cn(badge, STATUS_STYLE[status])}>{ru.workOrders.statuses[status]}</span>;
}

export function PriorityBadge({ priority }: { priority: WorkOrderPriorityValue }) {
  return <span className={cn(badge, PRIORITY_STYLE[priority])}>{ru.workOrders.priorities[priority]}</span>;
}
