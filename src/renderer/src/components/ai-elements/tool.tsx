import styles from '@/css/tool.module.css'
import { Collapsible } from "radix-ui";
import { Spinner } from "@/components/shadcn/spinner";

import { CheckCircleIcon, CircleSlashIcon, XCircleIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

type ToolStatus = "running" | "done" | "denied" | "failed";

const statusIcons: Record<ToolStatus, ReactNode> = {
  running: <Spinner className={styles.statusIconsSpinner} />,
  done: <CheckCircleIcon className={styles.statusIconsCheckCircleIcon} />,
  denied: <CircleSlashIcon className={styles.statusIconsCircleSlashIcon} />,
  failed: <XCircleIcon className={styles.statusIconsXCircleIcon} />,
};

export type ToolProps = ComponentProps<typeof Collapsible.Root>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible.Root
    data-slot="collapsible"
    className={`${styles.tool} ${className ?? ''}`}
    {...props}
  />
);

export type ToolHeaderProps = ComponentProps<"div"> & {
  title: string;
  status: ToolStatus | null;
};

export const ToolHeader = ({
  className,
  title,
  status,
  children,
  ...props
}: ToolHeaderProps) => (
  <div
    className={`${styles.toolHeader} ${className ?? ''}`}
    {...props}
  >
    {status ? <span className={styles.toolHeaderspan}>{statusIcons[status]}</span> : <span />}
    <span className={`${styles.toolHeader2} ${status === "running" ? styles.toolHeaderActive : ''}`}>{title}</span>
    {children && <div className={styles.toolHeaderdiv}>{children}</div>}
  </div>
);

export const ToolDetailsTrigger = Collapsible.Trigger;

export type ToolContentProps = ComponentProps<typeof Collapsible.Content>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <Collapsible.Content
    className={`${styles.toolContent} ${className ?? ''}`}
    {...props}
  />
);
