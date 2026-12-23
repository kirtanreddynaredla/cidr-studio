import { type Allocation, blankAllocation, type Design, emptyDesign } from '@/engine/model'

type Seed = Partial<Allocation> & { cidr: string; name: string }
const seed = (list: Seed[]): Allocation[] => list.map((s) => blankAllocation(s))

export interface Example {
  id: string
  title: string
  description: string
  mode: 'standard' | 'aws'
  build: () => Design
}

export const EXAMPLES: Example[] = [
  {
    id: 'campus',
    title: 'Campus network (192.168.0.0/16)',
    description: 'VLSM plan with unequal subnets and a fragmented free space.',
    mode: 'standard',
    build: () => ({
      ...emptyDesign('standard'),
      name: 'Campus network',
      parents: ['192.168.0.0/16'],
      allocations: seed([
        { name: 'Servers', cidr: '192.168.0.0/24', purpose: 'Servers', environment: 'Production', owner: 'Infrastructure' },
        { name: 'Staff LAN', cidr: '192.168.1.0/24', purpose: 'User LAN', environment: 'Production', owner: 'IT' },
        { name: 'Wi-Fi', cidr: '192.168.4.0/22', purpose: 'User LAN', environment: 'Production', owner: 'IT' },
        { name: 'Management', cidr: '192.168.8.0/26', purpose: 'Management', environment: 'Management', owner: 'NetOps' },
        { name: 'WAN link A', cidr: '192.168.8.64/31', purpose: 'Point-to-point', environment: 'Production', owner: 'NetOps' },
        { name: 'Guest', cidr: '192.168.16.0/23', purpose: 'Guest', environment: 'Other', owner: 'IT' },
      ]),
    }),
  },
  {
    id: 'office',
    title: 'Small office (10.10.0.0/24)',
    description: 'A single /24 carved into four /26 subnets, one still free.',
    mode: 'standard',
    build: () => ({
      ...emptyDesign('standard'),
      name: 'Small office',
      parents: ['10.10.0.0/24'],
      allocations: seed([
        { name: 'Users', cidr: '10.10.0.0/26', purpose: 'User LAN', environment: 'Production' },
        { name: 'Servers', cidr: '10.10.0.64/26', purpose: 'Servers', environment: 'Production' },
        { name: 'Voice', cidr: '10.10.0.128/26', purpose: 'Voice', environment: 'Production' },
      ]),
    }),
  },
  {
    id: 'aws-3tier',
    title: 'AWS 3-tier VPC, two AZs (10.0.0.0/16)',
    description: 'Web, app and database tiers across AZ-A and AZ-B plus a management subnet.',
    mode: 'aws',
    build: () => ({
      ...emptyDesign('aws'),
      name: 'Production VPC plan',
      vpcName: 'prod-vpc',
      parents: ['10.0.0.0/16'],
      allocations: seed([
        { name: 'App-AZ-A', cidr: '10.0.0.0/23', purpose: 'Private Application', az: 'AZ-A', environment: 'Production', routing: 'private' },
        { name: 'App-AZ-B', cidr: '10.0.2.0/23', purpose: 'Private Application', az: 'AZ-B', environment: 'Production', routing: 'private' },
        { name: 'Web-AZ-A', cidr: '10.0.4.0/24', purpose: 'Public', az: 'AZ-A', environment: 'Production', routing: 'public' },
        { name: 'Web-AZ-B', cidr: '10.0.5.0/24', purpose: 'Public', az: 'AZ-B', environment: 'Production', routing: 'public' },
        { name: 'DB-AZ-A', cidr: '10.0.6.0/25', purpose: 'Private Database', az: 'AZ-A', environment: 'Production', routing: 'private' },
        { name: 'DB-AZ-B', cidr: '10.0.6.128/25', purpose: 'Private Database', az: 'AZ-B', environment: 'Production', routing: 'private' },
        { name: 'Management', cidr: '10.0.7.0/26', purpose: 'Management', az: 'AZ-A', environment: 'Management', routing: 'private' },
      ]),
    }),
  },
  {
    id: 'aws-multi',
    title: 'AWS VPC with a secondary CIDR',
    description: 'Primary 10.0.0.0/20 plus secondary 10.1.0.0/20 used for shared services.',
    mode: 'aws',
    build: () => ({
      ...emptyDesign('aws'),
      name: 'Shared services VPC',
      vpcName: 'shared-vpc',
      parents: ['10.0.0.0/20', '10.1.0.0/20'],
      allocations: seed([
        { name: 'Private-AZ-A', cidr: '10.0.0.0/22', purpose: 'Private Application', az: 'AZ-A', routing: 'private' },
        { name: 'Private-AZ-B', cidr: '10.0.4.0/22', purpose: 'Private Application', az: 'AZ-B', routing: 'private' },
        { name: 'Shared-AZ-A', cidr: '10.1.0.0/24', purpose: 'Shared Services', az: 'AZ-A', routing: 'private' },
        { name: 'Transit-AZ-A', cidr: '10.1.1.0/28', purpose: 'Transit', az: 'AZ-A', routing: 'private' },
      ]),
    }),
  },
]
