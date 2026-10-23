import { useTranslation } from 'react-i18next'
import { Workflow } from 'lucide-react'
import { EmptyState, Help } from '../components/ui'
import { Toolbar } from '../components/chrome'

export function FlowsScreen() {
  const { t } = useTranslation()
  return (
    <div className="screen-frame">
      <Toolbar title={t('nav.flows')}>
        <Help term="flow" />
      </Toolbar>
      <div className="screen flows">
        <EmptyState icon={<Workflow size={22} />} title={t('flows.emptyTitle')} body={t('flows.emptyBody')} />
      </div>
    </div>
  )
}
