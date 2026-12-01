import { defineWithStrategy } from '../../packages/tiny-state-machine/core/src/model-definition'

export * from '../../packages/tiny-state-machine/core/src/index'

export const defineExplicit = (config: unknown) => defineWithStrategy(config, {}, 'explicit')
