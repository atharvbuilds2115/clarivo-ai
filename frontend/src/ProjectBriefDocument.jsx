import { forwardRef, useImperativeHandle } from 'react'
import './ProjectBriefDocument.css'

const knownBriefKeys = new Set([
  'project_overview',
  'confirmed_requirements',
  'unclear_requirements',
  'missing_information',
  'project_scope',
  'scope_in',
  'scope_out',
  'in_scope',
  'out_of_scope',
  'exclusions',
  'key_deliverables',
  'timeline_and_milestones',
  'goals_and_success_metrics',
  'assumptions',
  'constraints',
  'potential_risks',
  'client_clarification_questions',
  'final_deliverables_checklist',
  'acceptance_criteria',
  'revision_policy',
])

function valueText(value) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value && typeof value === 'object') {
    return value.item || value.title || value.question || value.text || value.criterion || JSON.stringify(value)
  }
  return ''
}

function valueItems(value) {
  if (Array.isArray(value)) return value.filter(item => valueText(item))
  if (typeof value === 'string') return value.split(/\r?\n/).map(item => item.trim()).filter(Boolean)
  return valueText(value) ? [value] : []
}

function editorText(value) {
  return Array.isArray(value)
    ? value.map(item => typeof item === 'string' ? item : valueText(item)).join('\n')
    : valueText(value)
}

function hasValue(value) {
  return valueItems(value).length > 0
}

function unique(items) {
  return [...new Map(items.map(item => [valueText(item).toLowerCase(), item])).values()]
}

function getScope(brief) {
  const inScope = valueItems(brief.scope_in || brief.in_scope)
  const outScope = valueItems(brief.scope_out || brief.out_of_scope || brief.exclusions)

  valueItems(brief.project_scope).forEach(item => {
    const text = valueText(item)
    const inMatch = text.match(/^\s*(?:in scope|included)\s*[:—-]\s*(.+)$/i)
    const outMatch = text.match(/^\s*(?:out of scope|excluded|not included)\s*[:—-]\s*(.+)$/i)
    if (inMatch) inScope.push(inMatch[1].trim())
    else if (outMatch) outScope.push(outMatch[1].trim())
    else inScope.push(text)
  })

  return { inScope: unique(inScope), outScope: unique(outScope) }
}

function parseDeliverable(value) {
  if (typeof value !== 'string') {
    return {
      title: valueText(value),
      description: value?.description || '',
      format: value?.format || value?.output_format || '',
      acceptanceCriteria: valueItems(value?.acceptance_criteria),
    }
  }

  const criteriaMatch = value.match(/^(.*?)\s+[—–-]\s*Acceptance criteria:\s*(.+)$/i)
  const descriptionMatch = value.match(/^(.*?)\s+[—–-]\s*Description:\s*(.+)$/i)
  const match = criteriaMatch || descriptionMatch
  return {
    title: match ? match[1].trim() : value.trim(),
    description: descriptionMatch ? descriptionMatch[2].trim() : '',
    format: '',
    acceptanceCriteria: criteriaMatch ? [criteriaMatch[2].trim()] : [],
  }
}

function getDeliverables(brief, result) {
  const briefRows = valueItems(brief.key_deliverables).map(parseDeliverable).filter(row => row.title)
  const savedRows = valueItems(result.deliverables).map(parseDeliverable).filter(row => row.title)

  const rows = briefRows.map(row => {
    const saved = savedRows.find(item => item.title.toLowerCase() === row.title.toLowerCase())
    return {
      ...saved,
      ...row,
      description: row.description || saved?.description || '',
      format: row.format || saved?.format || '',
      acceptanceCriteria: unique([
        ...row.acceptanceCriteria,
        ...valueItems(saved?.acceptanceCriteria),
      ]),
    }
  })

  savedRows.forEach(row => {
    if (!rows.some(item => item.title.toLowerCase() === row.title.toLowerCase())) rows.push(row)
  })
  return rows
}

function timelineValue(item, field) {
  if (item && typeof item === 'object') {
    const aliases = {
      phase: ['phase'],
      milestone: ['milestone', 'completion', 'goal'],
      duration: ['duration'],
      targetDate: ['target_date', 'targetDate'],
    }
    return valueText(aliases[field].map(key => item[key]).find(Boolean))
  }
  const match = String(item).match(new RegExp(`(?:^|;\\s*)${field === 'targetDate' ? 'target date' : field}:\\s*([^;]+)`, 'i'))
  return match ? match[1].trim() : ''
}

function getTimeline(brief) {
  return valueItems(brief.timeline_and_milestones).map(item => {
    const phase = timelineValue(item, 'phase')
    const milestone = timelineValue(item, 'milestone')
    const duration = timelineValue(item, 'duration')
    const targetDate = timelineValue(item, 'targetDate')
    const milestoneText = milestone || valueText(item)
    return {
      phase: phase || 'Not specified',
      milestone: targetDate && !/^not specified$/i.test(targetDate)
        ? `${milestoneText} (Target date: ${targetDate})`
        : milestoneText,
      duration: duration || 'Not specified',
    }
  }).filter(item => item.milestone)
}

function getRequirements(brief, result, type, key) {
  const sectionItems = valueItems(brief[key])
  const evidenceItems = valueItems(result.requirements?.[type])
  if (!sectionItems.length) {
    return evidenceItems.map(item => ({
      item: valueText(item),
      evidence: valueText(item?.evidence),
    }))
  }

  return sectionItems.map(item => {
    const label = valueText(item)
    const evidence = evidenceItems.find(candidate => valueText(candidate).toLowerCase() === label.toLowerCase())
    return {
      item: label,
      evidence: valueText(item?.evidence) || valueText(evidence?.evidence),
    }
  })
}

function getQuestions(brief, result) {
  const questions = valueItems(brief.client_clarification_questions)
  const details = valueItems(result.clarifications)
  if (!questions.length) {
    return details.map(item => ({
      question: valueText(item),
      priority: valueText(item?.priority),
      answered: item?.answered,
    }))
  }
  return questions.map(item => {
    const question = valueText(item)
    const detail = details.find(candidate => valueText(candidate).toLowerCase() === question.toLowerCase())
    return {
      question,
      priority: valueText(detail?.priority),
      answered: detail?.answered,
    }
  })
}

function humanize(key) {
  return key.replace(/_/g, ' ').replace(/\b\w/g, character => character.toUpperCase())
}

function renderList(items, className = '') {
  if (!items.length) return null
  return <ul className={className}>{items.map((item, index) => <li key={`${valueText(item)}-${index}`}>{valueText(item)}</li>)}</ul>
}

function DocumentSection({ title, children, className = '' }) {
  return <section className={`document-section ${className}`}>
    <h2>{title}</h2>
    <div className="document-section-content">{children}</div>
  </section>
}

function FieldEditor({ label, value, onChange, placeholder }) {
  return <label className="document-editor">{label}
    <textarea value={editorText(value)} onChange={event => onChange(event.target.value)} placeholder={placeholder} />
  </label>
}

function RequirementSection({ title, items, editing, brief, sectionKey, onUpdate }) {
  if (!items.length && !editing) return null
  return <DocumentSection title={title}>
    {editing && <FieldEditor label={`Edit ${title}`} value={brief[sectionKey]} onChange={value => onUpdate(sectionKey, value)} placeholder="Add only details supported by the project information." />}
    {items.length > 0
      ? <ul className="document-list document-evidence-list">{items.map((item, index) => <li key={`${item.item}-${index}`}>
        <span>{item.item}</span>
        {item.evidence && <small>Evidence: {item.evidence}</small>}
      </li>)}</ul>
      : <p className="document-empty-editor">No information added.</p>}
  </DocumentSection>
}

function getDocumentData(project, brief, result) {
  const scope = getScope(brief)
  const deliverables = getDeliverables(brief, result)
  const standaloneCriteria = valueItems(brief.acceptance_criteria)
  const acceptance = deliverables
    .filter(row => row.acceptanceCriteria.length)
    .map(row => ({ title: row.title, criteria: row.acceptanceCriteria }))
  const extras = Object.entries(brief).filter(([key, value]) => !knownBriefKeys.has(key) && hasValue(value))

  return {
    projectTitle: project.project_name || project.title || 'Project Brief',
    clientName: project.client_name || '',
    category: project.category || '',
    budget: typeof project.budget_range === 'string' ? project.budget_range.trim() : '',
    summary: brief.project_overview,
    scope,
    deliverables,
    timeline: getTimeline(brief),
    confirmed: getRequirements(brief, result, 'confirmed', 'confirmed_requirements'),
    unclear: getRequirements(brief, result, 'unclear', 'unclear_requirements'),
    missing: getRequirements(brief, result, 'missing', 'missing_information'),
    goals: brief.goals_and_success_metrics,
    assumptions: brief.assumptions,
    constraints: brief.constraints,
    risks: brief.potential_risks,
    questions: getQuestions(brief, result),
    acceptance,
    standaloneCriteria,
    revisionPolicy: brief.revision_policy,
    checklist: brief.final_deliverables_checklist,
    extras,
  }
}

function briefDocumentText(project, brief, result) {
  const data = getDocumentData(project, brief, result)
  const lines = [
    data.projectTitle,
    data.clientName && `Client: ${data.clientName}`,
    data.category && `Project type: ${data.category}`,
    data.budget && `Budget range: ${data.budget}`,
    '',
    'Executive Summary',
    editorText(data.summary),
    '',
    'Project Scope',
    ...data.scope.inScope.map(item => `In Scope: ${valueText(item)}`),
    ...data.scope.outScope.map(item => `Out of Scope: ${valueText(item)}`),
    '',
    'Deliverables',
    'Deliverable | Description | Format',
    ...data.deliverables.map(item => `${item.title} | ${item.description || 'Not specified'} | ${item.format || 'Not specified'}`),
    '',
    'Timeline & Milestones',
    'Phase | Milestone | Duration',
    ...data.timeline.map(item => `${item.phase} | ${item.milestone} | ${item.duration}`),
  ]

  const listSections = [
    ['Confirmed Requirements', data.confirmed.map(item => `${item.item}${item.evidence ? ` — Evidence: ${item.evidence}` : ''}`)],
    ['Unclear Requirements', data.unclear.map(item => `${item.item}${item.evidence ? ` — Evidence: ${item.evidence}` : ''}`)],
    ['Missing Information', data.missing.map(item => `${item.item}${item.evidence ? ` — Evidence: ${item.evidence}` : ''}`)],
    ['Goals & Success Metrics', valueItems(data.goals).map(valueText)],
    ['Assumptions', valueItems(data.assumptions).map(valueText)],
    ['Constraints', valueItems(data.constraints).map(valueText)],
    ['Potential Risks', valueItems(data.risks).map(valueText)],
    ['Client Clarification Questions', data.questions.map(item => {
      const priority = item.priority ? ` (${item.priority} priority)` : ''
      const answered = typeof item.answered === 'boolean' ? (item.answered ? ' — Answered' : ' — Open') : ''
      return `${item.question}${priority}${answered}`
    })],
    ['Final Deliverables Checklist', valueItems(data.checklist).map(valueText)],
  ]
  listSections.forEach(([title, items]) => {
    if (items.length) lines.push('', title, ...items.map(item => `• ${item}`))
  })
  if (data.acceptance.length || data.standaloneCriteria.length) {
    lines.push('', 'Acceptance Criteria')
    data.acceptance.forEach(group => lines.push(group.title, ...group.criteria.map(item => `• ${item}`)))
    lines.push(...data.standaloneCriteria.map(item => `• ${valueText(item)}`))
  }
  if (hasValue(data.revisionPolicy)) lines.push('', 'Revision Policy', editorText(data.revisionPolicy))
  data.extras.forEach(([key, value]) => lines.push('', humanize(key), editorText(value)))
  return lines.filter(line => line !== null && line !== undefined).join('\n')
}

const ProjectBriefDocument = forwardRef(function ProjectBriefDocument({
  project,
  brief,
  result,
  sample = false,
  editing = false,
  onUpdateSection = () => {},
}, ref) {
  const data = getDocumentData(project, brief, result)
  useImperativeHandle(ref, () => ({
    getText: () => briefDocumentText(project, brief, result),
  }), [project, brief, result])
  const edit = (key, label, placeholder) => editing
    ? <FieldEditor label={label} value={brief[key]} onChange={value => onUpdateSection(key, value)} placeholder={placeholder} />
    : null
  const sectionVisible = (value) => editing || (typeof value === 'boolean' ? value : hasValue(value))
  const renderValue = value => {
    const items = valueItems(value)
    if (!items.length) return <p className="document-empty-editor">No information provided.</p>
    if (items.length === 1 && typeof items[0] === 'string' && !String(value).includes('\n')) return <p>{items[0]}</p>
    return renderList(items)
  }

  return <article className="project-brief-document">
    <header className="document-header">
      <div className="document-brand"><img src="/clarivo-icon.png" alt="" /><span>CLARIVO AI</span><i>PROJECT BRIEF</i></div>
      {sample && <span className="document-sample-label">SAMPLE OUTPUT</span>}
      <h1>{data.projectTitle}</h1>
      <div className="document-metadata">
        {data.clientName && <div><span>CLIENT</span><strong>{data.clientName}</strong></div>}
        {data.category && <div><span>PROJECT TYPE</span><strong>{data.category}</strong></div>}
        {data.budget && <div><span>BUDGET RANGE</span><strong>{data.budget}</strong></div>}
      </div>
    </header>

    {sectionVisible(data.summary) && <DocumentSection title="Executive Summary">
      {edit('project_overview', 'Edit executive summary', 'Add a concise summary based on the client information.')}
      {!editing && renderValue(data.summary)}
    </DocumentSection>}

    {sectionVisible(data.scope.inScope.length || data.scope.outScope.length || brief.project_scope) && <DocumentSection title="Project Scope">
      {editing && <FieldEditor label="Edit project scope" value={brief.project_scope} onChange={value => onUpdateSection('project_scope', value)} placeholder={'In scope: ...\nOut of scope: ...'} />}
      {(data.scope.inScope.length > 0 || editing) && <div className="document-subsection">
        <h3>In Scope</h3>
        {renderList(data.scope.inScope)}
        {!data.scope.inScope.length && editing && <p className="document-empty-editor">No in-scope items added.</p>}
      </div>}
      {(data.scope.outScope.length > 0 || editing) && <div className="document-subsection">
        <h3>Out of Scope</h3>
        {renderList(data.scope.outScope)}
        {!data.scope.outScope.length && editing && <p className="document-empty-editor">No exclusions specified.</p>}
      </div>}
    </DocumentSection>}

    {sectionVisible(data.deliverables.length || brief.key_deliverables) && <DocumentSection title="Deliverables">
      {edit('key_deliverables', 'Edit deliverables and acceptance criteria', 'List each deliverable; include acceptance criteria only when supported by the client information.')}
      {data.deliverables.length > 0 && <div className="document-table-wrap"><table className="document-table">
        <thead><tr><th>Deliverable</th><th>Description</th><th>Format</th></tr></thead>
        <tbody>{data.deliverables.map((item, index) => <tr key={`${item.title}-${index}`}>
          <td data-label="Deliverable">{item.title}</td>
          <td data-label="Description">{item.description || <span className="document-not-specified">Not specified</span>}</td>
          <td data-label="Format">{item.format || <span className="document-not-specified">Not specified</span>}</td>
        </tr>)}</tbody>
      </table></div>}
      {!data.deliverables.length && editing && <p className="document-empty-editor">No deliverables added.</p>}
    </DocumentSection>}

    {sectionVisible(data.timeline.length || brief.timeline_and_milestones) && <DocumentSection title="Timeline &amp; Milestones">
      {edit('timeline_and_milestones', 'Edit timeline and milestones', 'Use Phase: ...; Milestone: ...; Duration: ... for each item.')}
      {data.timeline.length > 0 && <div className="document-table-wrap"><table className="document-table">
        <thead><tr><th>Phase</th><th>Milestone</th><th>Duration</th></tr></thead>
        <tbody>{data.timeline.map((item, index) => <tr key={`${item.milestone}-${index}`}>
          <td data-label="Phase">{item.phase}</td>
          <td data-label="Milestone">{item.milestone}</td>
          <td data-label="Duration">{item.duration}</td>
        </tr>)}</tbody>
      </table></div>}
      {!data.timeline.length && editing && <p className="document-empty-editor">No timeline information added.</p>}
    </DocumentSection>}

    <RequirementSection title="Confirmed Requirements" items={data.confirmed} editing={editing} brief={brief} sectionKey="confirmed_requirements" onUpdate={onUpdateSection} />
    <RequirementSection title="Unclear Requirements" items={data.unclear} editing={editing} brief={brief} sectionKey="unclear_requirements" onUpdate={onUpdateSection} />
    <RequirementSection title="Missing Information" items={data.missing} editing={editing} brief={brief} sectionKey="missing_information" onUpdate={onUpdateSection} />

    {sectionVisible(data.goals) && <DocumentSection title="Goals &amp; Success Metrics">
      {edit('goals_and_success_metrics', 'Edit goals and success metrics', 'Add only client-stated goals or metrics.')}
      {!editing && renderValue(data.goals)}
    </DocumentSection>}

    {sectionVisible(data.assumptions) && <DocumentSection title="Assumptions &amp; Exclusions">
      {hasValue(data.assumptions) && <div className="document-subsection"><h3>Assumptions</h3>
        {edit('assumptions', 'Edit assumptions', 'Add only explicitly identified assumptions.')}
        {!editing && renderValue(data.assumptions)}
      </div>}
      {!hasValue(data.assumptions) && editing && <FieldEditor label="Edit assumptions" value={brief.assumptions} onChange={value => onUpdateSection('assumptions', value)} placeholder="Add only explicitly identified assumptions." />}
    </DocumentSection>}

    {sectionVisible(data.constraints) && <DocumentSection title="Constraints">
      {edit('constraints', 'Edit constraints', 'Add only stated constraints.')}
      {!editing && renderValue(data.constraints)}
    </DocumentSection>}
    {sectionVisible(data.risks) && <DocumentSection title="Potential Risks">
      {edit('potential_risks', 'Edit potential risks', 'Add project-specific risks only.')}
      {!editing && renderValue(data.risks)}
    </DocumentSection>}
    {sectionVisible(data.questions.length > 0) && <DocumentSection title="Client Clarification Questions">
      {edit('client_clarification_questions', 'Edit clarification questions', 'Add focused questions about actual project gaps.')}
      {!editing && <ul className="document-list document-questions-list">{data.questions.map((item, index) => <li key={`${item.question}-${index}`}>
        <span>{item.question}</span>
        {(item.priority || typeof item.answered === 'boolean') && <small>{item.priority && `${item.priority} priority`}{item.priority && typeof item.answered === 'boolean' ? ' · ' : ''}{typeof item.answered === 'boolean' && (item.answered ? 'Answered' : 'Open')}</small>}
      </li>)}</ul>}
    </DocumentSection>}

    {(data.acceptance.length > 0 || data.standaloneCriteria.length > 0) && <DocumentSection title="Acceptance Criteria">
      {brief.acceptance_criteria !== undefined && edit('acceptance_criteria', 'Edit acceptance criteria', 'Add only agreed, observable completion criteria.')}
      {data.acceptance.length > 0 && <ul className="document-list document-acceptance-list">{data.acceptance.map(group => <li key={group.title}>
        <strong>{group.title}</strong><ul>{group.criteria.map((criterion, index) => <li key={`${criterion}-${index}`}>{valueText(criterion)}</li>)}</ul>
      </li>)}</ul>}
      {data.standaloneCriteria.length > 0 && renderList(data.standaloneCriteria)}
    </DocumentSection>}

    {sectionVisible(data.revisionPolicy) && <DocumentSection title="Revision Policy">
      {edit('revision_policy', 'Edit revision policy', 'Include only a revision policy provided by the client.')}
      {!editing && renderValue(data.revisionPolicy)}
    </DocumentSection>}

    {sectionVisible(data.checklist) && <DocumentSection title="Final Deliverables Checklist">
      {edit('final_deliverables_checklist', 'Edit final checklist', 'List final review and handoff tasks.')}
      {!editing && renderList(valueItems(data.checklist), 'document-checklist')}
    </DocumentSection>}

    {data.extras.map(([key, value]) => <DocumentSection title={humanize(key)} key={key}>
      {renderValue(value)}
    </DocumentSection>)}
    <footer className="document-footer"><span>CLARIVO AI · PROJECT BRIEF</span>{sample && <span>SAMPLE OUTPUT</span>}</footer>
  </article>
})

export default ProjectBriefDocument
