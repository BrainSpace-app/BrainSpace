import type { ComponentProps } from 'react'
import { Tabs as TabsPrimitive } from 'radix-ui'
import styles from '../../css/tabs.module.css'

function Tabs({ className = '', ...props }: ComponentProps<typeof TabsPrimitive.Root>) {
  return <TabsPrimitive.Root data-slot="tabs" className={`${styles.tabs} ${className}`} {...props} />
}

function TabsList({ className = '', ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List data-slot="tabs-list" className={`${styles.tabsList} ${className}`} {...props} />
}

function TabsTrigger({ className = '', ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger data-slot="tabs-trigger" className={`${styles.tabsTrigger} ${className}`} {...props} />
}

function TabsContent({ className = '', ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content data-slot="tabs-content" className={`${styles.tabsContent} ${className}`} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
