import ScientificQuality from '../../../src/components/project/scientific-quality.vue';

import { mockHttp } from '../../util/http';
import { mockLogin } from '../../util/session';

describe('ResLab live scientific quality', () => {
  beforeEach(mockLogin);

  it('loads only published eligible Forms on request', () => mockHttp()
    .mount(ScientificQuality, { props: { projectId: '1' } })
    .request(component => component.get('button').trigger('click'))
    .respondWithData(() => [
      { name: 'Synthetic pilot', xmlFormId: 'pilot', version: '1', publishedAt: '2026-12-28T10:00:00Z' },
      { name: 'Unpublished', xmlFormId: 'draft', version: '1', publishedAt: null }
    ])
    .afterResponses(component => {
      component.get('#quality-form').text().should.contain('Synthetic pilot');
      component.get('#quality-form').text().should.not.contain('Unpublished');
      component.find('.quality-grid').exists().should.be.false;
    }));

  it('loads sanitized field metadata and excludes repeat fields', () => mockHttp()
    .mount(ScientificQuality, { props: { projectId: '1' } })
    .request(component => component.get('button').trigger('click'))
    .respondWithData(() => [
      { name: 'Synthetic pilot', xmlFormId: 'pilot', version: '1', publishedAt: '2026-12-28T10:00:00Z' }
    ])
    .complete()
    .request(component => component.get('#quality-form').setValue('pilot'))
    .respondWithData(() => [
      { path: '/location', name: 'location', type: 'geopoint' },
      { path: '/visits', name: 'visits', type: 'repeat' },
      { path: '/visits/location', name: 'location', type: 'geopoint' }
    ])
    .afterResponses(component => {
      component.get('#quality-gps').text().should.contain('/location');
      component.get('#quality-gps').text().should.not.contain('/visits/location');
      component.find('.quality-grid').exists().should.be.false;
    }));

  it('renders a computed assessment from authenticated OData responses', () => mockHttp()
    .mount(ScientificQuality, { props: { projectId: '1' } })
    .request(component => component.get('button').trigger('click'))
    .respondWithData(() => [
      { name: 'Synthetic pilot', xmlFormId: 'pilot', version: '1', publishedAt: '2026-12-28T10:00:00Z' }
    ])
    .complete()
    .request(component => component.get('#quality-form').setValue('pilot'))
    .respondWithData(() => [{ path: '/location', name: 'location', type: 'geopoint' }])
    .complete()
    .request(async (component) => {
      await component.get('#quality-gps').setValue('/location');
      return component.get('button.btn-primary').trigger('click');
    })
    .respondWithData(() => ({
      '@odata.count': 1,
      value: [{
        __id: 'synthetic-1',
        __system: {
          submissionDate: '2026-12-28T10:00:00Z',
          updatedAt: null,
          edits: 0,
          formVersion: '1',
          deletedAt: null,
          status: null,
          submitterId: '5'
        },
        location: { type: 'Point', coordinates: [20, 10], properties: { accuracy: 4 } }
      }]
    }))
    .afterResponses(async (component) => {
      // Web Crypto resolves asynchronously after the HTTP response.
      const waitForHash = (attempt = 0) => {
        if (component.find('.quality-hash').exists() || attempt === 50)
          return Promise.resolve();
        return new Promise(resolve => { setTimeout(resolve, 20); })
          .then(() => waitForHash(attempt + 1));
      };
      await waitForHash();
      component.get('.quality-grid').text().should.contain('100.0%');
      component.get('.quality-grid').text().should.contain('4.0 m');
      component.get('.quality-hash').text().should.match(/^[a-f0-9]{64}$/);
      component.find('#quality-spatial-review').exists().should.be.false;
      await component.get('#quality-open-map').trigger('click');
      component.get('#quality-map-count').text().should.contain('1 of 1');
      await component.get('#quality-map-record').setValue('synthetic-1');
      component.get('.quality-map-detail').text().should.contain('Latitude: 10; longitude: 20');
      component.get('.quality-map-detail a').attributes('href').should.equal('/projects/1/forms/pilot/submissions/synthetic-1');
      component.get('#quality-map-export').element.disabled.should.be.true;
      await component.get('.quality-map-export input').setValue(true);
      component.get('#quality-map-export').element.disabled.should.be.false;
      await component.get('#quality-map-band').setValue('poor');
      component.get('#quality-map-count').text().should.contain('0 of 1');
      component.find('.quality-map-detail').exists().should.be.false;
      await component.get('#quality-gps').setValue('');
      component.find('#quality-spatial-review').exists().should.be.false;
      component.find('.quality-grid').exists().should.be.false;
    }));

  it('shows an error without fabricated metrics if the Form list fails', () => mockHttp()
    .mount(ScientificQuality, { props: { projectId: '1' } })
    .request(component => component.get('button').trigger('click'))
    .respondWithProblem()
    .afterResponses(component => {
      component.get('.quality-error').text().should.contain('Unable to assess');
      component.find('.quality-grid').exists().should.be.false;
    }));
});
