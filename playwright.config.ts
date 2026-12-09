import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'tests/browser',timeout:180000,use:{baseURL:process.env.TEST_BASE_URL||'http://localhost:8090',trace:'retain-on-failure',screenshot:'only-on-failure'},reporter:[['list'],['html',{open:'never'}]],workers:1});
