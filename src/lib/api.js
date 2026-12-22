const apiBase = import.meta.env.VITE_API_URL || '/api'
const TOKEN_KEY = 'quizora:auth_token'
const LEARNING_TOKEN_KEY = 'quizora:learning_token'

let unauthorizedHandler = null
let learningUnauthorizedHandler = null

export function getAuthToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function clearAuthToken() {
  setAuthToken('')
}

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = fn
}

export function setLearningUnauthorizedHandler(fn) {
  learningUnauthorizedHandler = fn
}

function getLearningToken() {
  try { return localStorage.getItem(LEARNING_TOKEN_KEY) || '' } catch { return '' }
}

function setLearningToken(token) {
  try {
    if (token) localStorage.setItem(LEARNING_TOKEN_KEY, token)
    else localStorage.removeItem(LEARNING_TOKEN_KEY)
  } catch { /* Storage may be unavailable. */ }
}

async function request(path, options = {}) {
  const { skipAuth = false, learningAuth = false, ...fetchOptions } = options
  const isFormData = fetchOptions.body instanceof FormData
  const token = learningAuth ? getLearningToken() : !skipAuth ? getAuthToken() : ''
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(fetchOptions.headers || {}),
  }

  const response = await fetch(`${apiBase}${path}`, { ...fetchOptions, headers })
  if (response.status === 401 && learningAuth && token === getLearningToken()) {
    setLearningToken('')
    learningUnauthorizedHandler?.()
  }
  if (response.status === 401 && !skipAuth && !learningAuth && !path.startsWith('/auth/login') && token === getAuthToken()) {
    clearAuthToken()
    unauthorizedHandler?.()
  }
  if (!response.ok) {
    throw new Error((await response.json().catch(() => ({}))).message || `API request failed (${response.status})`)
  }
  return response.status === 204 ? null : response.json()
}

export const learningApi = {
  public: (path, method = 'GET', payload) => request(`/learning/public${path}`, { method, skipAuth: true, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) }),
  token: getLearningToken,
  setToken: setLearningToken,
  staff: (path, method = 'GET', payload) => request(`/learning${path}`, { method, ...(payload === undefined ? {} : { body: payload instanceof File ? payload : JSON.stringify(payload) }), ...(payload instanceof File ? { headers: { 'Content-Type': 'application/octet-stream' } } : {}) }),
  uploadBook: ({ programId, title, file }, onProgress) => new Promise((resolve, reject) => {
    const query = new URLSearchParams({ programId, title, fileName: file.name, rightsStatus: 'AUTHORIZED' })
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${apiBase}/learning/books/intake?${query}`)
    xhr.setRequestHeader('Content-Type', 'application/octet-stream')
    xhr.setRequestHeader('Authorization', `Bearer ${getAuthToken()}`)
    xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress?.(Math.round(100 * event.loaded / event.total)) }
    xhr.onerror = () => reject(new Error('Book upload failed. Check the server connection and try again.'))
    xhr.onload = () => {
      let result
      try { result = JSON.parse(xhr.responseText) } catch { result = {} }
      if (xhr.status >= 200 && xhr.status < 300) resolve(result)
      else reject(new Error(result.message || `Book upload failed (${xhr.status})`))
    }
    xhr.send(file)
  }),
  student: (path, method = 'GET', payload) => request(`/learning${path}`, { method, learningAuth: true, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) }),
  login: payload => request('/learning/auth/login', { method: 'POST', body: JSON.stringify(payload), skipAuth: true }),
  logout: () => request('/learning/auth/logout', { method: 'POST', learningAuth: true }),
  changePassword: payload => request('/learning/auth/change-password', { method: 'POST', body: JSON.stringify(payload), learningAuth: true }),
  file: async (sourceId, student = true) => {
    const token = student ? localStorage.getItem(LEARNING_TOKEN_KEY) : getAuthToken()
    const response = await fetch(`${apiBase}/learning/sources/${sourceId}/file`, { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) throw new Error('Could not open source file.')
    return URL.createObjectURL(await response.blob())
  },
  staffDownload: async (path, fileName) => {
    const response = await fetch(`${apiBase}/learning${path}`, { headers: { Authorization: `Bearer ${getAuthToken()}` } })
    if (!response.ok) throw new Error('Could not download learning report.')
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = url; link.download = fileName; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
  studentDownload: async (path, fileName) => {
    const response = await fetch(`${apiBase}/learning${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem(LEARNING_TOKEN_KEY) || ''}` } })
    if (!response.ok) throw new Error('Could not download learning notes.')
    const url = URL.createObjectURL(await response.blob())
    const link = document.createElement('a')
    link.href = url; link.download = fileName; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },
}

export const api = {
  health: () => request('/health', { skipAuth: true }),
  authStatus: () => request('/auth/status'),
  authLogin: payload => request('/auth/login', { method: 'POST', body: JSON.stringify(payload), skipAuth: true }),
  authMe: () => request('/auth/me'),
  authLogout: () => request('/auth/logout', { method: 'POST' }),

  getSettings: () => request('/settings'),
  getStudents: () => request('/students'),
  saveStudent: student => request('/students', { method: 'POST', body: JSON.stringify(student) }),
  importStudents: file =>
    request(`/students/import?fileName=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/octet-stream' },
    }),
  updateStudent: (studentId, student) => request(`/students/${studentId}`, { method: 'PUT', body: JSON.stringify(student) }),
  deleteStudent: studentId => request(`/students/${studentId}`, { method: 'DELETE' }),
  setStudentActive: (studentId, active) =>
    request(`/students/${encodeURIComponent(studentId)}`, { method: 'PATCH', body: JSON.stringify({ active }) }),
  updateAiSettings: payload => request('/settings/ai', { method: 'PUT', body: JSON.stringify(payload) }),
  testAiSettings: payload => request('/settings/test-ai', { method: 'POST', body: JSON.stringify(payload || {}) }),

  analyzeDocument: (fileName, text) =>
    request('/analyze-document', { method: 'POST', body: JSON.stringify({ fileName, text }) }),
  suggestTopics: payload => request('/suggest-topics', { method: 'POST', body: JSON.stringify(payload) }),
  generatePool: payload => request('/generate-pool', { method: 'POST', body: JSON.stringify(payload) }),
  generateQuiz: payload =>
    request('/generate-quiz', { method: 'POST', body: JSON.stringify(payload) }),

  getQuiz: id => request(`/quizzes/${id}`),
  getDocument: id => request(`/documents/${id}`),
  getJob: id => request(`/jobs/${id}`),
  getStudentQuiz: id => request(`/quizzes/${id}?mode=student`, { skipAuth: true }),
  lookupStudent: (quizId, rollNumber) =>
    request(`/quizzes/${quizId}/student-lookup?rollNumber=${encodeURIComponent(rollNumber)}`, { skipAuth: true }),
  // payload: { rollNumber } for registered students, or the full walk-in form on an open exam.
  requestStudentCode: (quizId, payload) =>
    request(`/quizzes/${quizId}/student-verification/request`, {
      method: 'POST',
      body: JSON.stringify(typeof payload === 'string' ? { rollNumber: payload } : payload),
      skipAuth: true,
    }),
  getMyResult: (quizId, attemptId, token) =>
    request(`/quizzes/${quizId}/attempts/${encodeURIComponent(attemptId)}/result?token=${encodeURIComponent(token)}`, { skipAuth: true }),
  verifyStudentCode: (quizId, payload) =>
    request(`/quizzes/${quizId}/student-verification/verify`, { method: 'POST', body: JSON.stringify(payload), skipAuth: true }),
  saveQuiz: quiz => request(`/quizzes/${quiz.id}`, { method: 'PUT', body: JSON.stringify(quiz) }),
  endQuiz: id => request(`/quizzes/${id}/end`, { method: 'POST' }),
  listQuizzes: () => request('/quizzes'),
  launchQuiz: id => request(`/quizzes/${id}/launch`, { method: 'POST' }),
  reopenQuiz: id => request(`/quizzes/${id}/reopen`, { method: 'POST' }),
  deleteQuiz: id => request(`/quizzes/${id}`, { method: 'DELETE' }),

  listAdmins: () => request('/admins'),
  createAdmin: payload => request('/admins', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdmin: (id, patch) => request(`/admins/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  resetAdminPassword: (id, password) =>
    request(`/admins/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ password }) }),
  changePassword: payload => request('/auth/change-password', { method: 'POST', body: JSON.stringify(payload) }),
  getAttempts: id => request(`/quizzes/${id}/attempts`),
  claimAttempt: (id, attempt) =>
    request(`/quizzes/${id}/attempts/claim`, { method: 'POST', body: JSON.stringify(attempt), skipAuth: true }),
  addAttempt: (id, attempt) =>
    request(`/quizzes/${id}/attempts`, { method: 'POST', body: JSON.stringify(attempt), skipAuth: true }),
  updateAttempt: (quizId, attemptId, patch) =>
    request(`/quizzes/${quizId}/attempts/${attemptId}`, { method: 'PUT', body: JSON.stringify(patch) }),
  gradeAnswers: (questions, answers) =>
    request('/grade-answers', { method: 'POST', body: JSON.stringify({ questions, answers }), skipAuth: true }),
  uploadMaterial: (id, files, extractedText = '', topics = null) => {
    const body = new FormData()
    if (extractedText) body.append('extractedText', extractedText)
    if (topics?.length) body.append('topics', JSON.stringify(topics))
    for (const file of Array.isArray(files) ? files : [files]) {
      if (file) body.append('material', file)
    }
    return request(`/quizzes/${id}/material`, { method: 'POST', body })
  },
}
