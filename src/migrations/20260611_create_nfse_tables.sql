-- Migration: create NFS-e tables
-- Created: 2026-06-11
-- Related: NEX-1247

-- ============================================================
-- tenant_nfse_config
-- Per-tenant PlugNotas integration settings.
-- ============================================================
CREATE TABLE tenant_nfse_config (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               VARCHAR(100) NOT NULL UNIQUE,
    plugnotas_api_key       TEXT NOT NULL,
    cnpj                    VARCHAR(14) NOT NULL,
    inscricao_municipal     VARCHAR(20) NOT NULL,
    municipio_codigo_ibge   VARCHAR(10) NOT NULL,
    nome_fantasia           VARCHAR(255),
    serie_rps_padrao        VARCHAR(5) NOT NULL DEFAULT '1',
    tipo_rps_padrao         VARCHAR(5) NOT NULL DEFAULT '1',
    webhook_secret          TEXT,
    enabled                 BOOLEAN NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_tenant_nfse_config_tenant_id ON tenant_nfse_config(tenant_id);

COMMENT ON TABLE tenant_nfse_config IS 'Per-tenant NFS-e/PlugNotas configuration. Each of the 26 tenants can have independent CNPJ, credentials, and municipal settings.';
COMMENT ON COLUMN tenant_nfse_config.tenant_id IS 'ihold-ib tenant identifier (matches tenants table)';
COMMENT ON COLUMN tenant_nfse_config.cnpj IS 'CNPJ do prestador de serviços (14 digits, no formatting)';
COMMENT ON COLUMN tenant_nfse_config.inscricao_municipal IS 'Inscrição municipal do prestador no município';
COMMENT ON COLUMN tenant_nfse_config.municipio_codigo_ibge IS 'Código IBGE do município sede do prestador';
COMMENT ON COLUMN tenant_nfse_config.webhook_secret IS 'HMAC-SHA256 secret for PlugNotas webhook signature validation';

-- ============================================================
-- nfse_jobs
-- Tracks NFS-e emission jobs (one per RPS emission attempt).
-- ============================================================
CREATE TABLE nfse_jobs (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               VARCHAR(100) NOT NULL,
    plugnotas_protocolo     VARCHAR(100),
    status                  VARCHAR(20) NOT NULL DEFAULT 'pending'
                            CHECK (status IN ('pending', 'processing', 'authorized', 'cancelled', 'error')),
    nfse_numero             VARCHAR(50),
    xml_url                 TEXT,
    pdf_url                 TEXT,
    error                   TEXT,
    payload                 JSONB NOT NULL,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_nfse_jobs_tenant_id ON nfse_jobs(tenant_id);
CREATE INDEX idx_nfse_jobs_protocolo ON nfse_jobs(plugnotas_protocolo) WHERE plugnotas_protocolo IS NOT NULL;
CREATE INDEX idx_nfse_jobs_status ON nfse_jobs(status);
CREATE INDEX idx_nfse_jobs_stale ON nfse_jobs(created_at) WHERE status IN ('pending', 'processing');

COMMENT ON TABLE nfse_jobs IS 'NFS-e emission job queue. Each row tracks one async NFS-e emission from POST /nfse/emit to authorized/error.';
COMMENT ON COLUMN nfse_jobs.plugnotas_protocolo IS 'PlugNotas internal protocol ID, set after successful submission';
COMMENT ON COLUMN nfse_jobs.payload IS 'Original EmitNfseDto payload for audit/replay purposes';

-- ============================================================
-- updated_at trigger (optional — use if your ORM doesn't handle it)
-- ============================================================
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_tenant_nfse_config_updated_at
    BEFORE UPDATE ON tenant_nfse_config
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_nfse_jobs_updated_at
    BEFORE UPDATE ON nfse_jobs
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
