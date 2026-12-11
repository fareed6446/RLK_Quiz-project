// Main administrator accounts are created from the server terminal.
// Department admins are created by a main admin from the Admins page in the app.
// Inside Docker (run from the project folder on the VPS):
//   docker compose exec quizora node server/create-admin.js create "Full Name" email@example.com "Password"
//   docker compose exec quizora node server/create-admin.js reset  email@example.com "NewPassword"
//   docker compose exec quizora node server/create-admin.js list
//   docker compose exec quizora node server/create-admin.js remove email@example.com
import { hashPassword } from './auth.js'
import { addAdmin, flushDatabase, listAdmins, removeAdmin, updateAdminPassword } from './store.js'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MIN_PASSWORD = 8

function usage(message) {
  if (message) console.error(`\nError: ${message}`)
  console.log(`
Usage:
  node server/create-admin.js create "Full Name" email@example.com "Password"
  node server/create-admin.js reset  email@example.com "NewPassword"
  node server/create-admin.js list
  node server/create-admin.js remove email@example.com

Passwords must be at least ${MIN_PASSWORD} characters. Wrap values with spaces in quotes.
`)
  process.exit(message ? 1 : 0)
}

function checkEmail(email) {
  if (!EMAIL_PATTERN.test(String(email || '').trim())) usage(`"${email || ''}" is not a valid email address.`)
}

function checkPassword(password) {
  if (String(password || '').length < MIN_PASSWORD) usage(`Password must be at least ${MIN_PASSWORD} characters.`)
}

const [command, ...args] = process.argv.slice(2)

try {
  if (command === 'create') {
    const [name, email, password] = args
    if (String(name || '').trim().length < 2) usage('Please give the full name (at least 2 characters).')
    checkEmail(email)
    checkPassword(password)
    const admin = await addAdmin({ name, email, role: 'main', ...hashPassword(password) })
    console.log(`Main admin created: ${admin.name} <${admin.email}>`)
  } else if (command === 'reset') {
    const [email, password] = args
    checkEmail(email)
    checkPassword(password)
    const admin = await updateAdminPassword(email, hashPassword(password))
    console.log(`Password reset for ${admin.email}. Their existing sessions have been signed out.`)
  } else if (command === 'list') {
    const admins = await listAdmins()
    if (!admins.length) console.log('No admin accounts yet.')
    for (const admin of admins) {
      const role = admin.role === 'department' ? 'Department admin' : 'Main admin'
      const status = admin.active === false ? ', DEACTIVATED' : ''
      console.log(`- ${admin.name} <${admin.email}>  [${role}${status}]  (created ${admin.createdAt?.slice(0, 10) || '?'})`)
    }
  } else if (command === 'remove') {
    const [email] = args
    checkEmail(email)
    const admins = await listAdmins()
    if (admins.length === 1 && admins[0].email === String(email).trim().toLowerCase()) {
      usage('This is the only admin account. Create another admin before removing it.')
    }
    await removeAdmin(email)
    console.log(`Admin removed: ${String(email).trim().toLowerCase()}`)
  } else {
    usage(command ? `Unknown command "${command}".` : '')
  }
} catch (error) {
  console.error(`Error: ${error.message}`)
  process.exit(1)
}

// Write the change to the data file now; the running server notices it within a few seconds.
await flushDatabase()
