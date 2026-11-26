import { Lamp, LightingPlan, Workshop, ComputeResult, GrowthResult, EnergyResult } from './types';
import { Store, uid } from './core/db';
import { seedLamps, seedWorkshop, seedPlan } from './core/seed';
import { simulateGrowth, computeEnergy } from './core/growth';

export interface AppState {
  workshops: Workshop[];
  lamps: Lamp[];
  plans: LightingPlan[];
  currentWorkshopId: string;
  currentPlanId: string;
  result?: ComputeResult;
  growth?: GrowthResult;
  energy?: EnergyResult;
  resultKey?: string;
}

type Listener = (s: AppState) => void;

class Store2 {
  state: AppState = {
    workshops: [], lamps: [], plans: [],
    currentWorkshopId: '', currentPlanId: ''
  };
  private listeners = new Set<Listener>();

  subscribe(fn: Listener) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of this.listeners) fn(this.state); }

  async init() {
    const [workshops, lamps, plans] = await Promise.all([
      Store.listWorkshops(), Store.listLamps(), Store.listPlans()
    ]);
    if (lamps.length === 0) {
      const seeded = seedLamps();
      for (const l of seeded) await Store.putLamp(l);
      this.state.lamps = seeded;
    } else this.state.lamps = lamps;

    if (workshops.length === 0) {
      const ws = seedWorkshop();
      await Store.putWorkshop(ws);
      this.state.workshops = [ws];
    } else this.state.workshops = workshops;

    if (plans.length === 0) {
      const plan = seedPlan(this.state.workshops[0].id, this.state.lamps[0].id);
      await Store.putPlan(plan);
      this.state.plans = [plan];
    } else this.state.plans = plans;

    this.state.currentWorkshopId = this.state.workshops[0].id;
    this.state.currentPlanId = this.state.plans[0].id;
    this.emit();
  }

  get workshop(): Workshop {
    return this.state.workshops.find((w) => w.id === this.state.currentWorkshopId)!;
  }
  get plan(): LightingPlan {
    return this.state.plans.find((p) => p.id === this.state.currentPlanId)!;
  }
  lampMap(): Map<string, Lamp> {
    return new Map(this.state.lamps.map((l) => [l.id, l]));
  }

  async saveWorkshop(w: Workshop) {
    w.updatedAt = Date.now();
    await Store.putWorkshop(w);
    this.state.workshops = this.state.workshops.map((x) => (x.id === w.id ? w : x));
    this.emit();
  }
  async addWorkshop(w: Workshop) {
    await Store.putWorkshop(w);
    this.state.workshops = [...this.state.workshops, w];
    this.state.currentWorkshopId = w.id;
    this.emit();
  }
  async deleteWorkshop(id: string) {
    await Store.deleteWorkshop(id);
    this.state.workshops = this.state.workshops.filter((w) => w.id !== id);
    if (this.state.currentWorkshopId === id && this.state.workshops[0]) {
      this.state.currentWorkshopId = this.state.workshops[0].id;
    }
    this.emit();
  }

  async saveLamp(l: Lamp) {
    l.updatedAt = Date.now();
    await Store.putLamp(l);
    this.state.lamps = this.state.lamps.map((x) => (x.id === l.id ? l : x));
    this.emit();
  }
  async addLamp(l: Lamp) {
    await Store.putLamp(l);
    this.state.lamps = [...this.state.lamps, l];
    this.emit();
  }
  async deleteLamp(id: string) {
    await Store.deleteLamp(id);
    this.state.lamps = this.state.lamps.filter((l) => l.id !== id);
    this.emit();
  }

  async savePlan(p: LightingPlan) {
    p.updatedAt = Date.now();
    await Store.putPlan(p);
    this.state.plans = this.state.plans.map((x) => (x.id === p.id ? p : x));
    this.emit();
  }
  async addPlan(p: LightingPlan) {
    await Store.putPlan(p);
    this.state.plans = [...this.state.plans, p];
    this.state.currentPlanId = p.id;
    this.emit();
  }
  async duplicatePlan(id: string): Promise<LightingPlan> {
    const src = this.state.plans.find((p) => p.id === id)!;
    const copy: LightingPlan = structuredClone(src);
    copy.id = uid('plan');
    copy.name = src.name + '（副本）';
    copy.updatedAt = Date.now();
    await Store.putPlan(copy);
    this.state.plans = [...this.state.plans, copy];
    this.emit();
    return copy;
  }
  async deletePlan(id: string) {
    await Store.deletePlan(id);
    this.state.plans = this.state.plans.filter((p) => p.id !== id);
    if (this.state.currentPlanId === id && this.state.plans[0]) {
      this.state.currentPlanId = this.state.plans[0].id;
    }
    this.emit();
  }

  selectWorkshop(id: string) { this.state.currentWorkshopId = id; this.emit(); }
  selectPlan(id: string) {
    this.state.currentPlanId = id;
    this.state.result = undefined; this.state.growth = undefined; this.state.energy = undefined;
    this.emit();
  }

  setResult(result: ComputeResult, key: string) {
    this.state.result = result; this.state.resultKey = key;
    const growth = simulateGrowth(result, this.plan, this.lampMap());
    const energy = computeEnergy(result, this.plan, this.lampMap(), growth, this.workshop.racks.length);
    this.state.growth = growth;
    this.state.energy = energy;
    this.emit();
  }

  newId(prefix: string) { return uid(prefix); }
}

export const store = new Store2();
