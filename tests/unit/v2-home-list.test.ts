/** The member line under each group on Home. */
import { describe, it, expect } from 'vitest';
import { memberLine } from '../../src/v2/ui/viewModel';

const me = 'me';
const m = (pubkey: string, displayName: string) => ({ pubkey, displayName });

describe('memberLine', () => {
  it('says when you are alone', () => {
    expect(memberLine([m(me, 'Aditi Rao')], me)).toBe('Just you so far');
    expect(memberLine([], me)).toBe('Just you so far');
  });

  it('lists you first, then first names', () => {
    expect(memberLine([m('k', 'Karan Mehta'), m(me, 'Aditi Rao'), m('p', 'Priya Nair')], me)).toBe('You, Karan, Priya');
    expect(memberLine([m(me, 'Aditi'), m('r', 'Rhea Varma')], me)).toBe('You, Rhea');
  });

  it('shows the first three and counts the rest', () => {
    const big = [m(me, 'A'), m('1', 'Karan'), m('2', 'Priya'), m('3', 'Sameer'), m('4', 'Rhea'), m('5', 'Dev')];
    expect(memberLine(big, me)).toBe('You, Karan, Priya + 3');
  });

  it('works with group members whose keys are Pubkey objects', () => {
    const g = [{ pubkey: { value: me }, displayName: 'Aditi' }, { pubkey: { value: 'k' }, displayName: 'Karan Mehta' }];
    expect(memberLine(g, me)).toBe('You, Karan');
  });

  it('copes with a blank name', () => {
    expect(memberLine([m(me, 'A'), m('x', '  ')], me)).toBe('You, Someone');
  });
});
