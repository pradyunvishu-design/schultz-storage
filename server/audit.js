export async function audit(service, actor, action, entityType = null, entityId = null, metadata = {}) {
  try {
    const actorId = typeof actor === 'object' && actor ? actor.adminUserId || null : null
    const actorLabel = typeof actor === 'object' && actor ? 'admin' : String(actor || 'system')
    await service.from('audit_logs').insert({
      actor_admin_id: actorId,
      actor_label: actorLabel,
      action,
      entity_type: entityType,
      entity_id: entityId == null ? null : String(entityId),
      metadata,
    })
  } catch (error) {
    console.error('[audit]', error.code || '', error.message || String(error))
  }
}
