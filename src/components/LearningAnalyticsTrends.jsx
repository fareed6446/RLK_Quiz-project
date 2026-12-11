import { useEffect, useState } from 'react'
import { learningApi } from '../lib/api'

export function LearningAnalyticsTrends({ cohortId }) {
  const [days, setDays] = useState(14)
  const [trend, setTrend] = useState(null)
  const [comparison, setComparison] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    setError('')
    Promise.all([
      learningApi.staff(`/analytics/trends?days=${days}${cohortId ? `&cohortId=${encodeURIComponent(cohortId)}` : ''}`),
      learningApi.staff('/analytics/comparison'),
    ]).then(([nextTrend, nextComparison]) => { if (active) { setTrend(nextTrend); setComparison(nextComparison) } }).catch(failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [cohortId, days])
  return <div className="learning-grid"><section className="card card-padded"><h2>Practice trend</h2><label className="learning-field"><span>Recent days</span><select value={days} onChange={event => setDays(Number(event.target.value))}>{[7, 14, 30, 90].map(value => <option key={value} value={value}>{value} days</option>)}</select></label>{error && <p role="alert">{error}</p>}{trend && <div className="learning-table"><table><thead><tr><th>Date (UTC)</th><th>Attempts</th><th>Accuracy</th></tr></thead><tbody>{trend.series.map(day => <tr key={day.date}><td>{day.date}</td><td>{day.attempts}</td><td>{day.accuracyPercent === null ? 'No graded attempts' : <><meter min="0" max="100" value={day.accuracyPercent} /> {day.accuracyPercent}%</>}</td></tr>)}</tbody></table></div>}</section><section className="card card-padded"><h2>Cohort comparison</h2><p>Average accuracy is the mean of learners who completed a practice attempt in the last 30 days.</p>{comparison && <div className="learning-table"><table><thead><tr><th>Cohort</th><th>Learners</th><th>Read coverage</th><th>Assessed topics</th><th>Recent accuracy</th></tr></thead><tbody>{comparison.cohorts.map(row => <tr key={row.cohortId}><td>{row.cohortName}</td><td>{row.learners}</td><td>{row.coveragePercent}%</td><td>{row.assessedNodes}</td><td>{row.meanLearnerAccuracy === null ? 'Unassessed' : `${row.meanLearnerAccuracy}%`}</td></tr>)}</tbody></table></div>}</section></div>
}
