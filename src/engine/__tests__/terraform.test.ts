import { describe, expect, it } from 'vitest'
import { designToTerraform, hclString } from '../terraform'
import { design } from './helpers'

describe('Terraform export', () => {
  it('emits vpc, secondary association and subnets with safe strings', () => {
    const d = design('10.0.0.0/16', ['10.0.0.0/24', '10.1.0.0/24', '10.0.1.0/29'], 'aws')
    d.parents = ['10.0.0.0/16', '10.1.0.0/16']
    d.vpcName = 'prod "vpc"'
    d.allocations[0].name = 'Web ${evil} AZ-A'
    d.allocations[1].name = 'Shared'
    const r = designToTerraform(d)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.hcl).toContain('resource "aws_vpc" "main"')
    expect(r.hcl).toContain('cidr_block = "10.0.0.0/16"')
    expect(r.hcl).toContain('Name = "prod \\"vpc\\""')
    expect(r.hcl).toContain('resource "aws_vpc_ipv4_cidr_block_association" "secondary_1"')
    expect(r.hcl).toContain('resource "aws_subnet" "web_evil_az_a"')
    expect(r.hcl).toContain('Name = "Web $${evil} AZ-A"')
    expect(r.hcl).toContain('depends_on = [aws_vpc_ipv4_cidr_block_association.secondary_1]')
    expect(r.hcl).toContain('# skipped') // the /29 is not a valid AWS subnet
    expect(r.hcl).not.toContain('cidr_block = "10.0.1.0/29"')
  })
  it('is AWS only and escapes HCL', () => {
    expect(designToTerraform(design('10.0.0.0/16')).ok).toBe(false)
    expect(hclString('a"b\\c\n${x}%{y}')).toBe('a\\"b\\\\c\\n$${x}%%{y}')
  })
})
