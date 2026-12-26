import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { inspectModelFile, validateModels } from './validate-models.mjs'

async function withTempDirectory(run) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'ticktale-live2d-'))
  try {
    await run(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

test('reports a warning when a motion entry has no File field', async () => {
  await withTempDirectory(async (directory) => {
    const modelPath = path.join(directory, 'model0.json')
    await writeJson(modelPath, {
      FileReferences: {
        Motions: {
          ExpressionOnly: [{ Name: 'smile', Expression: 'smile.exp3' }],
        },
      },
    })

    const issues = await inspectModelFile(modelPath)

    assert.deepEqual(issues, [
      {
        severity: 'warning',
        code: 'MOTION_FILE_MISSING',
        file: modelPath,
        reference: 'ExpressionOnly[0]',
      },
    ])
  })
})

test('reports an error when a referenced model asset does not exist', async () => {
  await withTempDirectory(async (directory) => {
    const modelPath = path.join(directory, 'model0.json')
    await writeJson(modelPath, {
      FileReferences: {
        Moc: 'missing.moc3',
      },
    })

    const issues = await inspectModelFile(modelPath)

    assert.deepEqual(issues, [
      {
        severity: 'error',
        code: 'REFERENCED_FILE_NOT_FOUND',
        file: modelPath,
        reference: 'missing.moc3',
      },
    ])
  })
})

test('accepts a model whose referenced files all exist', async () => {
  await withTempDirectory(async (directory) => {
    const modelPath = path.join(directory, 'model0.json')
    await writeFile(path.join(directory, 'model.moc3'), '', 'utf8')
    await writeFile(path.join(directory, 'idle.motion3.json'), '{}', 'utf8')
    await writeJson(modelPath, {
      FileReferences: {
        Moc: 'model.moc3',
        Motions: {
          Idle: [{ File: 'idle.motion3.json' }],
        },
      },
    })

    assert.deepEqual(await inspectModelFile(modelPath), [])
  })
})

test('reports invalid model JSON as an error', async () => {
  await withTempDirectory(async (directory) => {
    const modelPath = path.join(directory, 'model0.json')
    await writeFile(modelPath, '{invalid', 'utf8')

    const issues = await inspectModelFile(modelPath)

    assert.equal(issues.length, 1)
    assert.equal(issues[0].severity, 'error')
    assert.equal(issues[0].code, 'INVALID_MODEL_JSON')
    assert.equal(issues[0].file, modelPath)
  })
})

test('finds model files recursively', async () => {
  await withTempDirectory(async (directory) => {
    const nestedDirectory = path.join(directory, 'character')
    const modelPath = path.join(nestedDirectory, 'character.model3.json')
    await writeJson(modelPath, { FileReferences: {} })

    const issues = await validateModels(directory)

    assert.deepEqual(issues, [])
  })
})

test('web models retain resolvable expression, hit-area and follow-up commands', async () => {
  for (const id of [1, 2, 3]) {
    const url = new URL(`../../public/live2d/${id}/${id}.model3.json`, import.meta.url)
    const { FileReferences, Commands, HitAreas } = JSON.parse(await readFile(url, 'utf8'))
    const groups = { ...Commands, ...FileReferences.Motions }
    const expressions = new Set(FileReferences.Expressions.map(entry => entry.Name))
    function checkTarget(target) {
      const [group, name] = target.split(':')
      assert.ok(groups[group]?.some(action => !name || action.Name === name), `${id}: ${target}`)
    }
    for (const area of HitAreas) checkTarget(area.Motion)
    for (const action of Object.values(groups).flat()) {
      if (action.NextMtn) checkTarget(action.NextMtn)
      if (action.Expression) assert.ok(expressions.has(action.Expression), action.Expression)
    }
  }
})
