import type { ComponentProps } from 'react'
import { Tabs as Primitive } from 'radix-ui'
import styles from '../../css/Tabs.module.css'

export const Tabs = Primitive.Root
export const TabsContent = Primitive.Content

export function TabsList(props: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List {...props} className={styles.list} />
}

export function TabsTrigger(props: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger {...props} className={styles.trigger} />
}
