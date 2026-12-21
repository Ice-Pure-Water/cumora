/** Projects: named, tinted bundles of related rooms. */
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { api, getServerOrigin, type ApiProject } from '@/api/client'
import { getLocalProjectPath, setLocalProjectPath } from '@/lib/server-setup'
import { useT } from '@/lib/i18n'
import { isElectron } from '@/lib/runtime'
import { haptic } from '../../haptics'
import type { Route } from '../../router'
import { Dialog, Spinner } from '../../ui/primitives'
import { IPlus } from '../../ui/icons'
import { Badge, closeSheet, count, ErrorLine, errorText, List, LongList, openSheet, Row, SkeletonRows } from './parts'

function ProjectsPageRow({ p, onArchive, onEdit, onOpen }: {
  p: ApiProject
  onArchive: (p: ApiProject) => void
  onEdit: (p: ApiProject) => void
  onOpen: (p: ApiProject) => void
}) {
  const t = useT()
  const archived = p.status === 'archived'
  const rules = [p.contextRules, p.contextMemory, p.contextTask].filter((value) => value?.trim()).length
  return (
    <Row
      find={false}
      dim={archived}
      lead={<span className="nx-me-swatch" style={p.color ? { background: p.color } : undefined} aria-hidden />}
      label={<>{p.name}{archived && <Badge>{t('me.projects.archived')}</Badge>}</>}
      hint={`${p.description || t('me.projects.noDescription')} · ${count(t, p.conversationCount, 'me.projects.roomOne', 'me.projects.rooms')}${rules ? ` · ${t('me.projects.contextConfigured', { n: rules })}` : ''}`}
    >
      <button type="button" className="nx-me-btn" onClick={() => onOpen(p)}>{t('me.projects.open')}</button>
      <button type="button" className="nx-me-btn" onClick={() => onEdit(p)}>{t('me.projects.edit')}</button>
      <button type="button" className="nx-me-btn" onClick={() => onArchive(p)}>
        {t(archived ? 'me.projects.restore' : 'me.projects.archive')}
      </button>
    </Row>
  )
}

const ProjectRow = memo(ProjectsPageRow)

function LocalProjectRoot() {
  const t = useT()
  const origin = getServerOrigin() || location.origin
  const [path, setPath] = useState(() => getLocalProjectPath(origin) ?? '')
  const [error, setError] = useState<string | null>(null)
  const choose = async () => {
    setError(null)
    if (!isElectron || !window.cumora?.project) {
      setError(t('me.projects.localPathUnavailable'))
      return
    }
    const result = await window.cumora.project.chooseDirectory()
    if (result.canceled || !result.path) return
    setLocalProjectPath(origin, result.path)
    setPath(result.path)
  }
  return (
    <List>
      <Row
        find={false}
        label={t('me.projects.localPath')}
        hint={path || t('me.projects.localPathHint')}
      >
        <button type="button" className="nx-me-btn" onClick={() => void choose()}>
          {t('me.projects.chooseLocalPath')}
        </button>
      </Row>
      {error && <ErrorLine message={error} />}
    </List>
  )
}

function NewProjectForm({ onCreated }: { onCreated: () => Promise<void> }) {
  const t = useT()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true)
    setError(null)
    try {
      await api.createProject({ name: trimmed, description: description.trim() })
      await onCreated()
      haptic('success')
      closeSheet('new-project')
    } catch (e) {
      haptic('error')
      setError(errorText(e))
      setBusy(false)
    }
  }
  return (
    <form className="nx-form" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.name')}</span>
        <input className="nx-input" value={name} disabled={busy} placeholder={t('me.projects.namePh')} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.description')}</span>
        <input className="nx-input" value={description} disabled={busy} placeholder={t('me.projects.descriptionPh')} onChange={(e) => setDescription(e.target.value)} />
      </label>
      {error && <ErrorLine message={error} />}
      <div className="nx-form__actions">
        <button type="button" className="nx-btn nx-btn--outline" onClick={() => closeSheet('new-project')}>{t('common.cancel')}</button>
        <button type="submit" className="nx-btn nx-btn--primary" disabled={busy || !name.trim()}>
          {busy && <Spinner />}
          {t('me.projects.create')}
        </button>
      </div>
    </form>
  )
}

function ProjectEditDialog({ project, onClose, onSaved }: {
  project: ApiProject
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const t = useT()
  const [name, setName] = useState(project.name)
  const [description, setDescription] = useState(project.description ?? '')
  const [contextRules, setContextRules] = useState(project.contextRules ?? '')
  const [contextMemory, setContextMemory] = useState(project.contextMemory ?? '')
  const [contextTask, setContextTask] = useState(project.contextTask ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setBusy(true)
    setError(null)
    try {
      await api.updateProject(project.id, { name: trimmed, description: description.trim(), contextRules: contextRules.trim(), contextMemory: contextMemory.trim(), contextTask: contextTask.trim() })
      await onSaved()
      haptic('success')
      onClose()
    } catch (e) {
      haptic('error')
      setError(errorText(e))
      setBusy(false)
    }
  }
  return (
    <form className="nx-form" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.name')}</span>
        <input className="nx-input" value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.description')}</span>
        <input className="nx-input" value={description} disabled={busy} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.contextRules')}</span>
        <textarea className="nx-input nx-scroll" rows={4} value={contextRules} disabled={busy} placeholder={t('me.projects.contextRulesPh')} onChange={(e) => setContextRules(e.target.value)} />
      </label>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.contextMemory')}</span>
        <textarea className="nx-input nx-scroll" rows={4} value={contextMemory} disabled={busy} placeholder={t('me.projects.contextMemoryPh')} onChange={(e) => setContextMemory(e.target.value)} />
      </label>
      <label className="nx-field">
        <span className="nx-field__label">{t('me.projects.contextTask')}</span>
        <textarea className="nx-input nx-scroll" rows={3} value={contextTask} disabled={busy} placeholder={t('me.projects.contextTaskPh')} onChange={(e) => setContextTask(e.target.value)} />
      </label>
      {error && <ErrorLine message={error} />}
      <div className="nx-form__actions">
        <button type="button" className="nx-btn nx-btn--outline" onClick={onClose}>{t('common.cancel')}</button>
        <button type="submit" className="nx-btn nx-btn--primary" disabled={busy || !name.trim()}>
          {busy && <Spinner />}
          {t('me.projects.save')}
        </button>
      </div>
    </form>
  )
}

export function ProjectsPage({ route }: { route: Route }) {
  const t = useT()
  const [projects, setProjects] = useState<ApiProject[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [editing, setEditing] = useState<ApiProject | null>(null)

  const load = useCallback(async () => {
    setLoadError(null)
    try {
      setProjects(await api.listProjects())
    } catch (e) {
      setLoadError(errorText(e))
    }
  }, [])
  useEffect(() => { void load() }, [load])

  // Optimistic: the row changes at once and changes back if the server refuses.
  const archive = useCallback(async (p: ApiProject) => {
    const next = p.status === 'archived' ? 'active' : 'archived'
    const put = (status: ApiProject['status']) => setProjects((cur) => cur && cur.map((x) => (x.id === p.id ? { ...x, status } : x)))
    setActionError(null)
    put(next)
    try {
      await api.archiveProject(p.id, next === 'archived')
    } catch (e) {
      put(p.status)
      setActionError(errorText(e))
    }
  }, [])

  const visible = useMemo(() => (projects ?? []).filter((p) => showArchived || p.status === 'active'), [projects, showArchived])
  const archivedCount = useMemo(() => (projects ?? []).filter((p) => p.status === 'archived').length, [projects])

  return (
    <>
      <p className="nx-me-intro">{t('me.projects.intro')}</p>
      <LocalProjectRoot />
      <div className="nx-me-acts nx-me-acts--start">
        <button type="button" className="nx-me-btn nx-me-btn--primary" onClick={() => openSheet(route, 'new-project')}>
          <IPlus />
          {t('me.projects.new')}
        </button>
        {(archivedCount > 0 || showArchived) && (
          <button type="button" className="nx-me-btn nx-me-btn--text" aria-pressed={showArchived} onClick={() => setShowArchived((v) => !v)}>
            {t(showArchived ? 'me.projects.hideArchived' : 'me.projects.showArchived', { n: archivedCount })}
          </button>
        )}
      </div>
      {loadError && <ErrorLine message={loadError} onRetry={() => void load()} />}
      {actionError && <ErrorLine message={actionError} />}
      {projects === null ? (
        !loadError && <SkeletonRows n={3} />
      ) : (
        <List>
          {visible.length === 0
            ? <p className="nx-me-empty">{t('me.projects.empty')}</p>
            : <LongList items={visible} itemKey={(p) => p.id}>{(p) => <ProjectRow p={p} onArchive={archive} onEdit={setEditing} onOpen={setEditing} />}</LongList>}
        </List>
      )}
      <Dialog open={route.search.get('sheet') === 'new-project'} onClose={() => closeSheet('new-project')} title={t('me.projects.new')}>
        <NewProjectForm onCreated={load} />
      </Dialog>
      {editing && (
        <Dialog open onClose={() => setEditing(null)} title={t('me.projects.edit')}>
          <ProjectEditDialog project={editing} onClose={() => setEditing(null)} onSaved={load} />
        </Dialog>
      )}
    </>
  )
}
