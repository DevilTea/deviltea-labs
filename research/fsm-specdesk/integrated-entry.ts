import { defineWithStrategy } from '../../packages/merifold/src/core/model-definition'

export * from '../../packages/merifold/src/core/index'

export const defineExplicit = (config: unknown) => defineWithStrategy(config, {}, 'explicit')
