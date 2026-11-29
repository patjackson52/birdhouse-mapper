import {render,screen,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
const prepared=vi.hoisted(()=>({value:true}));
vi.mock('../client',()=>({usePublicCache:()=>({prepared:prepared.value})}));
vi.mock('next/link',()=>({default:({href,children,...props}:{href:string;children:React.ReactNode})=><a href={href} data-live-next="true" {...props}>{children}</a>}));
import Link from '../Link';
afterEach(cleanup);
it('keeps original link styling while using direct cached map documents for prepared item links',()=>{
  prepared.value=true;render(<Link href="/?item=33333333-3333-4333-8333-333333333333" className="card">Fixture item</Link>);
  const link=screen.getByRole('link');expect(link).toHaveAttribute('href','/map?item=33333333-3333-4333-8333-333333333333');expect(link).toHaveClass('card');expect(link).not.toHaveAttribute('data-live-next');
});
it('retains Next navigation on ordinary/account-bound pages',()=>{
  prepared.value=false;render(<Link href="/?item=33333333-3333-4333-8333-333333333333">Fixture item</Link>);
  expect(screen.getByRole('link')).toHaveAttribute('data-live-next','true');
});
