import React from 'react'
import { ArrowRight, ChevronRight, UserRound } from 'lucide-react'
import { Badge } from './Canvas.jsx'
import { kinds } from '../shared/model.mjs'
import { ScenarioRoute } from './Scenarios.jsx'
import { SheetDialog } from './SheetDialog.jsx'
import '../styles/entries.css'

export function EntryOverview({ people, open }) {
  const person = people.find(({ entries }) => entries[0].scenarios.length) || people[0]
  const { target, scenarios } = person.entries[0]
  const count = people.reduce((sum, role) => sum + role.entries.length, 0)
  const action = scenarios[0]?.steps[0].action
  return (
    <button className="entryOverview" type="button" aria-haspopup="dialog" onClick={open}>
      <UserRound className="entryIcon" aria-hidden="true" />
      <span className="entrySummary">
        <span className="entryPath">
          <strong>{person.name}</strong>
          <span className="entryDestination">
            <ArrowRight aria-hidden="true" />
            <span className="srOnly">обращается к</span>
            <strong>{target.name}</strong>
          </span>
        </span>
        {action && <small>{action}</small>}
      </span>
      {count > 1 && <span className="entryCount">Все входы ({count})</span>}
      <ChevronRight className="entryChevron" aria-hidden="true" />
    </button>
  )
}

function EntryTarget({ entry: { target, scenarios }, action, names }) {
  return (
    <li className="entryTarget">
      <div className="entryAddress">
        <Badge kind={target.kind} />
        <span>
          <strong>{target.name}</strong>
          <small>{kinds[target.kind]}</small>
        </span>
      </div>
      {scenarios.length ? (
        scenarios.map((item) => (
          <div className="entryAction" key={item.id}>
            <p>{item.steps[0].action}</p>
            <details className="entryRoute">
              <summary>{item.name}</summary>
              <ScenarioRoute item={item} names={names} />
            </details>
          </div>
        ))
      ) : (
        <p>{action}</p>
      )}
    </li>
  )
}

export function EntryDetails({ model, people, selected, close }) {
  const shown = selected ? [selected] : people
  const names = new Map(model.nodes.map(({ id, name }) => [id, name]))
  const title = shown.length === 1 ? shown[0].name : 'Участники'
  return (
    <SheetDialog title={title} className="scenarioSheet entrySheet" close={close}>
      <div className="scenarioReading" role="region" tabIndex={0} aria-label="Взаимодействия">
        <h3>С чем взаимодействует</h3>
        {shown.map((person) => (
          <section className="entryGroup" key={person.id}>
            {shown.length > 1 && <h4>{person.name}</h4>}
            <ul>
              {person.entries.map((entry) => (
                <EntryTarget
                  key={entry.target.id}
                  entry={entry}
                  action={person.action}
                  names={names}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </SheetDialog>
  )
}
