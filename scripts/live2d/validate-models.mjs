import { access, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const MODEL_FILE_PATTERN = /(?:model\d*|.+\.model3)\.json$/i
const REMOTE_REFERENCE_PATTERN = /^(?:data:|https?:\/\/)/i

async function pathExists(filePath) {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

function appendReference(references, value) {
  if (typeof value === 'string' && value.trim() !== '') {
    references.push(value)
  }
}

function collectReferences(fileReferences) {
  const references = []
  appendReference(references, fileReferences.Moc)
  appendReference(references, fileReferences.Physics)
  appendReference(references, fileReferences.PhysicsV2?.File)
  appendReference(references, fileReferences.Pose)
  appendReference(references, fileReferences.UserData)
  appendReference(references, fileReferences.DisplayInfo)

  for (const texture of fileReferences.Textures ?? []) {
    appendReference(references, texture)
  }

  for (const expression of fileReferences.Expressions ?? []) {
    appendReference(references, expression?.File)
  }

  for (const motions of Object.values(fileReferences.Motions ?? {})) {
    for (const motion of motions ?? []) {
      appendReference(references, motion?.File)
      appendReference(references, motion?.Sound)
    }
  }

  return [...new Set(references)]
}

export async function inspectModelFile(filePath) {
  let model
  try {
    model = JSON.parse(await readFile(filePath, 'utf8'))
  } catch (error) {
    return [{
      severity: 'error',
      code: 'INVALID_MODEL_JSON',
      file: filePath,
      reference: error instanceof Error ? error.message : String(error),
    }]
  }

  const issues = []
  const fileReferences = model.FileReferences ?? {}

  for (const [groupName, motions] of Object.entries(fileReferences.Motions ?? {})) {
    for (const [index, motion] of (motions ?? []).entries()) {
      if (typeof motion?.File !== 'string' || motion.File.trim() === '') {
        issues.push({
          severity: 'warning',
          code: 'MOTION_FILE_MISSING',
          file: filePath,
          reference: `${groupName}[${index}]`,
        })
      }
    }
  }

  for (const reference of collectReferences(fileReferences)) {
    if (REMOTE_REFERENCE_PATTERN.test(reference)) continue
    const referencedPath = path.resolve(path.dirname(filePath), reference)
    if (!(await pathExists(referencedPath))) {
      issues.push({
        severity: 'error',
        code: 'REFERENCED_FILE_NOT_FOUND',
        file: filePath,
        reference,
      })
    }
  }

  return issues
}

async function findModelFiles(directory) {
  const modelFiles = []
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      modelFiles.push(...await findModelFiles(entryPath))
    } else if (entry.isFile() && MODEL_FILE_PATTERN.test(entry.name)) {
      modelFiles.push(entryPath)
    }
  }
  return modelFiles
}

export async function validateModels(rootDirectory) {
  const modelFiles = await findModelFiles(rootDirectory)
  const issues = []
  for (const modelFile of modelFiles) {
    issues.push(...await inspectModelFile(modelFile))
  }
  return issues
}

async function main() {
  const rootDirectory = path.resolve(process.argv[2] ?? 'public/live2d')
  const issues = await validateModels(rootDirectory)

  for (const issue of issues) {
    const relativeFile = path.relative(process.cwd(), issue.file)
    const writer = issue.severity === 'error' ? console.error : console.warn
    writer(`${issue.severity.toUpperCase()} ${issue.code} ${relativeFile}: ${issue.reference}`)
  }

  const errors = issues.filter((issue) => issue.severity === 'error').length
  const warnings = issues.length - errors
  console.log(`Live2D model validation: ${errors} error(s), ${warnings} warning(s).`)
  if (errors > 0) process.exitCode = 1
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : ''
if (invokedPath === import.meta.url) {
  await main()
}
