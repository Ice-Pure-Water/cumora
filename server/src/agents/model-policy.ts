/**
 * Model policy — the big (brain) model is spent ONLY on real tasks: an agent's
 * actual conversational output that humans read. Everything else (triage,
 * summarization, classification, palette, gender inference, …) is auxiliary
 * "cerebellum" work and MUST run on the small support model.
 *
 * Model IDs come from the server model directory or, when a bot selects a
 * reusable model combination, from that combination's resolved entries.
 * `enforceModelPolicy` is the single chokepoint: it logs loudly and falls back
 * to the support model when auxiliary work tries to spend a big model.
 */
import { notifyAlert } from '../alerting.js'
import {
  activeModelCombination,
  isModelCombinationSpec,
  serverModelDefaults,
  type ModelCombination,
} from '../model-config.js'

export type ModelPurpose =
  // Real tasks — the ONLY purposes allowed to use the big/brain model.
  | 'agent-turn' // main turn: the agent responding to a real conversation
  | 'convene-speech' // convene: the agent's spoken contribution in a live session
  // Auxiliary cerebellum work — MUST use the small support model.
  | 'inbox-triage'
  | 'completion-verify'
  | 'compaction'
  | 'steer-summary'
  | 'convene-decision'
  | 'agenda'
  | 'palette'
  | 'gender'
  | 'message-routing'

const REAL_TASK_PURPOSES: ReadonlySet<ModelPurpose> = new Set<ModelPurpose>([
  'agent-turn',
  'convene-speech',
])

/** The model combination a bot selected (`combo:<id>`), or null. */
export function personaCombination(personaModel?: string | null): ModelCombination | null {
  if (!isModelCombinationSpec(personaModel)) return null
  return activeModelCombination(personaModel)
}

function requireConfigured(model: string, workload: string): string {
  if (model) return model
  throw new Error(`server model provider is not configured for ${workload}; open Admin → Models and configure a provider and model`)
}

/** The small/cerebellum model for all auxiliary work. */
export function supportModel(personaModel?: string | null, personaFastModel?: string | null): string {
  const combination = personaCombination(personaModel)
  if (combination) {
    // The optional combination tiers follow the combination's main model.
    return requireConfigured(combination.models.support || combination.models.agent, 'auxiliary tasks')
  }
  if (typeof personaFastModel === 'string' && personaFastModel) return personaFastModel
  return requireConfigured(serverModelDefaults().models.support, 'auxiliary tasks')
}

/** The big/brain model for a real task (a per-agent override wins). */
export function realTaskModel(personaModel?: string | null): string {
  const combination = personaCombination(personaModel)
  if (combination?.models.agent) return combination.models.agent
  if (isModelCombinationSpec(personaModel)) {
    throw new Error(`model combination "${personaModel}" is not available in the active server provider; open Admin → Models to configure it`)
  }
  if (typeof personaModel === 'string' && personaModel) return personaModel
  return requireConfigured(serverModelDefaults().models.agent, 'agent turns')
}

export function compactionModel(personaModel?: string | null): string {
  const combination = personaCombination(personaModel)
  if (combination) {
    return requireConfigured(
      combination.models.compaction || combination.models.support || combination.models.agent,
      'summaries',
    )
  }
  return requireConfigured(serverModelDefaults().models.compaction, 'summaries')
}

function configuredBigModels(): Set<string> {
  const models = new Set<string>()
  const serverAgent = serverModelDefaults().models.agent
  if (serverAgent) models.add(serverAgent)
  return models
}

/**
 * Guard a model selection at the call site. Returns the model to actually use.
 * If a non-real-task purpose is about to spend a server-default big/brain
 * model, log an error and fall back to the support model.
 */
export function enforceModelPolicy(model: string, purpose: ModelPurpose, personaModel?: string | null): string {
  const models = serverModelDefaults().models
  if (!model) return supportModel()
  // A bot-selected combination is an explicit operator model set: its support
  // or summary model may intentionally reuse the server's main model id.
  if (personaCombination(personaModel)) return model
  if (!REAL_TASK_PURPOSES.has(purpose) && configuredBigModels().has(model) && model !== models.support) {
    const fallback = supportModel()
    const msg =
      `[model-policy] VIOLATION: purpose "${purpose}" attempted the BIG model "${model}". ` +
      `Only real tasks (${[...REAL_TASK_PURPOSES].join(', ')}) may use the big model; ` +
      `forcing the support model "${fallback}".`
    console.error(msg)
    // P0: an unnecessary big-brain selection reached runtime — page immediately.
    // notifyAlert never throws/blocks; fire-and-forget so the policy stays sync.
    void notifyAlert({
      label: 'model-policy.violation',
      error: new Error(`big model used for non-real-task purpose "${purpose}"`),
      extras: { purpose, attemptedModel: model, forcedModel: fallback },
    })
    return fallback
  }
  return model
}
