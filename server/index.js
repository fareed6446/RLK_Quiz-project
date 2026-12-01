import 'dotenv/config'
import { createApiApp } from './app.js'

const port = Number(process.env.PORT || 3001)
const app = await createApiApp(process.env)

app.listen(port, () => console.log(`Quizora API listening on http://localhost:${port}`))
